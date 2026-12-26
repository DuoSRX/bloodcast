// No pointer into Blood memory outlives its call. PVR2 finishes before
// handoff. The UI may still be reading older targets on its own queue.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <math.h>
#include <stdint.h>

typedef struct {
    uint32_t first, count, list, isp, tsp, pcw;
    int32_t texture;
    uint32_t cutoff, x0, y0, x1, y1, bump, mipAdjust, aniso, stencilMode;
} Draw;
_Static_assert(sizeof(Draw) == 64, "MetalDraw ABI");

typedef struct {
    float logicalW, logicalH, inset, maxInvW;
    float pixelW, pixelH;
    uint32_t shadow, wire;
    uint32_t fogRam, fogVert, clampMin, clampMax;
    float fogDensity;
    uint32_t fogTable[128];
    uint32_t poolSize;
} Screen;

// Embed MSL so the installed binary works independently of its working directory.
#define MSL(...) @#__VA_ARGS__
static NSString *const shader = @"#include <metal_stdlib>\n" MSL(
    using namespace metal;
    struct Screen {
        float width, height, inset, maxInvW;
        float pixelW, pixelH;
        uint shadow, wire;
        uint fogRam, fogVert, clampMin, clampMax;
        float fogDensity;
        uint fogTable[128];
        uint poolSize;
    };
    struct Draw {
        uint first, count, list, isp, tsp, pcw;
        int texture;
        uint cutoff, x0, y0, x1, y1, bump, mipAdjust, aniso, stencilMode;
    };
    struct Vertex {
        float x,y,invW,u,v,r,g,b,a,ro,go,bo,ao;
    };
    struct Interpolants {
        float4 pos [[position]];
        float2 uv;
        float4 color;
        float4 offset;
        float invW [[center_no_perspective]];
    };
    vertex Interpolants project(uint i [[vertex_id]], device const Vertex *vertices [[buffer(0)]],
                                constant Screen &s [[buffer(1)]]) {
        Vertex v = vertices[i];
        float2 ndc = float2((v.x + s.inset) * (2.f / s.width) - 1.f, 1.f - v.y * (2.f / s.height));
        float z = clamp(v.invW, 1.e-20f, s.maxInvW);
        float w = 1.f / z;
        // Fog uses raw screen-linear reciprocal W, independent of depth
        // normalization. UV and both colors stay perspective-correct.
        return {float4(ndc * w, min((z / s.maxInvW) * w, w), w),
                float2(v.u,v.v), float4(v.r,v.g,v.b,v.a), float4(v.ro,v.go,v.bo,v.ao), v.invW};
    }

    inline float4 argb(uint word) {
        return float4((word >> 16) & 255, (word >> 8) & 255, word & 255, word >> 24) / 255.f;
    }
    inline float fogFactor(float invW, constant Screen &s) {
        uint bits = as_type<uint>(clamp(invW * s.fogDensity, 1.f, 255.99998f)) - 0x3f800000u;
        uint word = s.fogTable[bits >> 19];
        return mix(float(word >> 8), float(word & 255), float(bits & 0x7ffff) / 524288.f) / 255.f;
    }

    // Bump angles count in steps of 1/256, except that byte 255 means 256.
    inline float turn(float value) {
        float steps = value * 255.f;
        return (steps + max(0.f, steps - 254.f)) / 256.f;
    }
    // Screen-space steps of the normalized UVs, scaled by the guest's bias.
    // U/W and V/W are linear on screen, so the quotient rule is exact at each
    // pixel. Differences of the divided UVs are not: they average over the
    // quad, and a helper pixel beyond the horizon even flips their sign.
    struct Footprint { float2 dx, dy; };
    inline Footprint footprint(Interpolants v, constant Draw &d) {
        float2 st = v.uv * v.invW;
        float scale = float(d.mipAdjust) * 0.25f / max(v.invW, 1.e-20f);
        return {(dfdx(st) - v.uv * dfdx(v.invW)) * scale, (dfdy(st) - v.uv * dfdy(v.invW)) * scale};
    }
    // The hardware takes D, the longer screen-space texel step, and reads one
    // level: its exponent. Trilinear pass A scales that level by one minus the
    // fraction of D, pass B the next level by the fraction, and the guest adds
    // them. With AF the two passes share one filtered color but still need
    // their complementary weights, even when submitted separately.
    // Returns the level and the weight of the finished color.
    inline float2 mipLevel(Footprint f, constant Draw &d, float2 size) {
        float2 dx = f.dx * size, dy = f.dy * size;
        // Interpolation can leave an exact power of two a few ulps short.
        float D = sqrt(max(dot(dx,dx), dot(dy,dy))) * 1.0005f;
        uint bits = D >= 1.f ? as_type<uint>(D) : 0x3f800000u;
        float level = float((bits >> 23) - 127);
        float part = float(bits & 0x7fffff) / 8388608.f;
        // Punch-through polygons cannot blend two passes.
        uint filter = d.list == 4 ? 0 : (d.tsp >> 13) & 3;
        return filter == 2 ? float2(level, 1.f - part) : filter == 3 ? float2(level + 1.f, part) : float2(level, 1.f);
    }

    inline void clipUser(Interpolants v, constant Screen &s, constant Draw &d) {
        uint mode = (d.pcw >> 16) & 3;
        if (mode >= 2) {
            float2 p = v.pos.xy * float2(s.pixelW, s.pixelH) - float2(s.inset, 0);
            bool inside = p.x >= d.x0 && p.y >= d.y0 && p.x < d.x1 && p.y < d.y1;
            if (inside != (mode == 2)) discard_fragment();
        }
    }
    // The two halves share this per-sample reciprocal W, including on
    // sloping receivers. Leave the real ISP depth untouched until shading.
    struct ReceiverDepth { float z [[color(4)]]; };
    fragment ReceiverDepth receiverDepth(Interpolants v [[stage_in]]) {
        return {v.invW};
    }
    fragment void crossing(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                           constant Draw &d [[buffer(1)]], float receiver [[color(4)]]) {
        clipUser(v, s, d);
        if (v.invW < receiver) discard_fragment();
    }
    inline float4 shade(Interpolants v, constant Screen &s, constant Draw &d,
                        texture2d<float> tex, sampler smp) {
        clipUser(v, s, d);
        if (d.list & 1) return float4(0);
        float4 c = v.color;
        if (!(d.tsp & 0x100000)) c.a = 1;
        uint fog = (d.tsp >> 22) & 3;
        if (fog == 3) c = float4(argb(s.fogRam).rgb, fogFactor(v.invW, s));
        float weight = 1.f;
        if (d.texture >= 0) {
            float2 uv = clamp(v.uv, -65536.f, 65536.f);
            float4 t;
            // Trilinear passes still need complementary weights when the
            // guest's chain is replaced by a one-pixel image.
            if (tex.get_num_mip_levels() > 1 || ((d.tsp >> 13) & 3) > 1) {
                // Derive the footprint before clamping. The sampler handles
                // repeat and mirror, so tile boundaries never enter the deltas.
                Footprint f = footprint(v, d);
                float2 choice = mipLevel(f, d, float2(tex.get_width(), tex.get_height()));
                weight = choice.y;
                t = d.aniso == 16
                    ? tex.sample(smp, uv, gradient2d(clamp(f.dx, -65536.f, 65536.f), clamp(f.dy, -65536.f, 65536.f)))
                    : tex.sample(smp, uv, level(choice.x));
            } else t = tex.sample(smp, uv, level(0.f));
            if (d.bump) {
                // The high byte spans a quadrant, the low byte a full turn.
                // The offset word holds K1/K2/K3/Q. R and Q share an encoding.
                float elevation = turn(t.r) * M_PI_2_F;
                float delta = (turn(t.g) - turn(v.offset.b)) * (2.f * M_PI_F);
                float intensity = v.offset.a + v.offset.r * sin(elevation)
                                + v.offset.g * cos(elevation) * cos(delta);
                t = float4(1, 1, 1, saturate(intensity));
                v.offset = 0;
            } else if (d.tsp & 0x80000) t.a = 1;
            switch ((d.tsp >> 6) & 3) {
                case 0: c = t; break;
                case 1: c = float4(c.rgb * t.rgb, t.a); break;
                case 2: c.rgb = mix(c.rgb, t.rgb, t.a); break;
                default: c *= t; break;
            }
        }
        c = saturate(float4(c.rgb + v.offset.rgb, c.a));
        if (d.tsp & 0x200000) c = min(argb(s.clampMax), max(argb(s.clampMin), c));
        if (fog == 0) c.rgb = mix(c.rgb, argb(s.fogRam).rgb, fogFactor(v.invW, s));
        if (fog == 1 && (d.pcw & 12) == 12) c.rgb = mix(c.rgb, argb(s.fogVert).rgb, saturate(v.offset.a));
        c *= weight;
        if (d.list == 4) {
            if (c.a < float(d.cutoff) / 255.f) discard_fragment();
            c.a = 1.f;
        }
        return c;
    }
    fragment float4 primary(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                            constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                            sampler smp [[sampler(0)]]) {
        return shade(v, s, d, tex, smp);
    }
    // Framebuffer fetch reads the previous accumulation value at this pixel
    // in raster order, including overlaps within a single draw call.
    struct Secondary { float4 rgba [[color(1)]]; };
    fragment Secondary accumulate(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                                 constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                                 sampler smp [[sampler(0)]], float4 previous [[color(1)]]) {
        float4 c = shade(v, s, d, tex, smp);
        return {(d.tsp & 0x02000000) ? previous : c};
    }
    fragment float4 resolve(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                            constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                            sampler smp [[sampler(0)]], float4 previous [[color(1)]]) {
        shade(v, s, d, tex, smp);
        return previous;
    }
    inline float4 factor(uint code, float4 other, float src, float dst) {
        switch (code) {
            case 0: return 0;
            case 1: return 1;
            case 2: return other;
            case 3: return 1 - other;
            case 4: return src;
            case 5: return 1 - src;
            case 6: return dst;
            default: return 1 - dst;
        }
    }
    // Keep the first two fragments in tile memory. Framebuffer fetch in
    // raster order gives every overlapping primitive a stable local ordinal,
    // including triangles merged into a single draw. z holds TSP[31:24] and
    // this ordinal. The spare w lanes hold the count and spill chain head.
    struct Layers {
        uint4 a [[color(2), raster_order_group(0)]];
        uint4 b [[color(3), raster_order_group(0)]];
    };
    [[early_fragment_tests]]
    fragment Layers gather(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                           constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                           sampler smp [[sampler(0)]], Layers layers,
                           device uint4 *nodes [[buffer(2), raster_order_group(0)]],
                           device atomic_uint *counters [[buffer(3)]]) {
        float4 c = shade(v, s, d, tex, smp);
        uint count = layers.a.w;
        uint4 node = uint4(as_type<uint>(v.invW), pack_float_to_unorm4x8(c),
                           (d.tsp & 0xff000000u) | count, 0);
        if (!count) layers.a = node;
        else if (count == 1) layers.b = node;
        else {
            if (count > 16) return layers;
            // Stripe the allocator across pixels rather than serializing
            // every fragment in the frame on a single atomic.
            uint stripe = (uint(v.pos.x) & 15) | ((uint(v.pos.y) & 15) << 4);
            uint id = atomic_fetch_add_explicit(counters + stripe, 1u, memory_order_relaxed) * 256 + stripe;
            if (count == 16 || id >= s.poolSize) {
                atomic_store_explicit(counters + 256, 1u, memory_order_relaxed);
                layers.a.w = 17;
                return layers;
            }
            node.w = layers.b.w;
            nodes[id] = node;
            layers.b.w = id + 1;
        }
        layers.a.w = count + 1;
        return layers;
    }
    inline bool behind(uint3 a, uint3 b) {
        return as_type<float>(a.x) < as_type<float>(b.x) ||
               (a.x == b.x && (a.z & 255) < (b.z & 255));
    }
    inline void composite(uint3 node, thread float4 &color, thread float4 &accum) {
        uint tsp = node.z;
        bool secondary = tsp & 0x01000000;
        float4 src = (tsp & 0x02000000) ? accum : unpack_unorm4x8_to_float(node.y);
        float4 dst = secondary ? accum : color;
        float4 sum = src * factor(tsp >> 29, dst, src.a, dst.a)
                   + dst * factor((tsp >> 26) & 7, src, src.a, dst.a);
        float4 result = round(saturate(sum) * 255.f) / 255.f;
        if (secondary) accum = result;
        else color = result;
    }
    fragment float4 sortedColor(float4 color [[color(0)]], Layers layers,
                                device const uint4 *nodes [[buffer(2), raster_order_group(0)]]) {
        uint count = layers.a.w;
        if (!count || count > 16) return color;
        float4 accum = 0;
        uint3 a = layers.a.xyz, b = layers.b.xyz;
        if (count == 1) {
            composite(a, color, accum);
            return color;
        }
        if (behind(b,a)) { uint3 tmp = a; a = b; b = tmp; }
        if (count == 2) {
            composite(a, color, accum);
            composite(b, color, accum);
            return color;
        }
        uint3 sorted[16];
        sorted[0] = a;
        sorted[1] = b;
        uint link = layers.b.w;
        for (uint i = 2; i < count; ++i) {
            uint4 next = nodes[link - 1];
            link = next.w;
            uint j = i;
            while (j && behind(next.xyz, sorted[j-1])) {
                sorted[j] = sorted[j-1];
                --j;
            }
            sorted[j] = next.xyz;
        }
        for (uint i = 0; i < count; ++i) composite(sorted[i], color, accum);
        return color;
    }
    // Wireframe marks one guest pixel inside every edge on top of the shaded
    // picture. Edges replace whatever the material would have blended, so this
    // path blends in the shader and always carries both color targets.
    struct Targets { float4 color [[color(0)]]; float4 accum [[color(1)]]; };
    struct Outlined {
        float4 pos [[position]];
        float2 uv;
        float4 color;
        float4 offset;
        float invW [[center_no_perspective]];
        float3 bary [[barycentric_coord, center_no_perspective]];
    };
    fragment Targets outline(Outlined v [[stage_in]], constant Screen &s [[buffer(0)]],
                             constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                             sampler smp [[sampler(0)]], bool front [[front_facing]],
                             float4 color [[color(0)]], float4 accum [[color(1)]]) {
        float3 dx = dfdx(v.bary), dy = dfdy(v.bary);
        bool edge = any(v.bary * s.pixelW <= sqrt(dx * dx + dy * dy));
        float4 c = saturate(shade({v.pos, v.uv, v.color, v.offset, v.invW}, s, d, tex, smp));
        bool toAccum = d.list == 2 && (d.tsp & 0x01000000);
        if (d.list == 2) {
            if (d.tsp & 0x02000000) c = accum;
            float4 old = toAccum ? accum : color;
            c = c * factor(d.tsp >> 29, old, c.a, old.a) + old * factor((d.tsp >> 26) & 7, c, c.a, old.a);
        }
        if (edge) c = front ? float4(220,20,60,255)/255.f : float4(0,1,1,1);
        if (toAccum) return {color, c};
        return {c, accum};
    }
    vertex float4 fullscreen(uint i [[vertex_id]]) {
        return float4(i == 1 ? 3 : -1, i == 2 ? 3 : -1, 0, 1);
    }
    fragment float4 attenuate(float4 c [[color(0)]], constant Screen &s [[buffer(0)]]) {
        c.rgb = floor(round(c.rgb * 255.f) * float(s.shadow & 255) / 256.f) / 255.f;
        return c;
    }
    // One fragment is one display pixel. The window shows the result unscaled,
    // because resampling a scanline or grille pattern turns it into bands.
    fragment float4 phosphor(float4 pos [[position]], texture2d<float> src [[texture(0)]],
                             constant float2 &size [[buffer(0)]]) {
        constexpr sampler smp(filter::linear, address::clamp_to_edge);
        // Average every guest texel under this pixel when the picture shrinks.
        uint2 taps = uint2(clamp(ceil(float2(src.get_width(), src.get_height()) / size), 1.f, 8.f));
        float3 rgb = 0;
        for (uint y = 0; y < taps.y; y++)
            for (uint x = 0; x < taps.x; x++)
                rgb += src.sample(smp, (pos.xy - 0.5f + (float2(x, y) + 0.5f) / float2(taps)) / size).rgb;
        rgb /= float(taps.x * taps.y);
        // Add only a little spill from bright neighbours.
        float rows = size.y / 480.f;
        float2 step = float2(max(1.f, floor(rows / 2.f)), 0.f);
        float3 halo = (src.sample(smp, (pos.xy - step.xy) / size).rgb + src.sample(smp, (pos.xy + step.xy) / size).rgb
                     + src.sample(smp, (pos.xy - step.yx) / size).rgb + src.sample(smp, (pos.xy + step.yx) / size).rgb) * 0.25f;
        rgb += halo * halo * float3(0.065f, 0.045f, 0.026f);
        // A whole number of pixels per scanline keeps them all alike. Below
        // two per guest row the accent stays faint so lettering is legible.
        uint2 p = uint2(pos.xy);
        uint period = max(2u, uint(round(rows)));
        float beam = rows < 2.f ? (p.y & 1u ? 0.94f : 1.02f)
                   : 0.95f + 0.105f * cos(6.2831853f * (float(p.y % period) - float((period - 1u) / 2u)) / float(period));
        float3 grille = float3(0.985f);
        grille[p.x % 3u] = 1.03f;
        float2 q = pos.xy * 2.f / size - 1.f;
        float radius = dot(q, q);
        return float4(rgb * grille * beam * (1.f - 0.032f * radius * radius), 1.f);
    }
);
#undef MSL

// Four address bits for each of point, linear and anisotropic filtering.
enum { SamplerCount = 3 * 16 };
// Bits 0 and 2 are the single-volume receiver and attenuation mask.
// Both passes use bit 1 for parity. Bit 3 selects the dual material.
enum DepthKind {
    DepthSurface = 0, DepthOutside = 32, DepthInside = 48,
    DepthVolume = 64, DepthVolumeOpen, DepthFoldInclude, DepthFoldExclude,
    DepthClearParity, DepthShadow, DepthReceiver, DepthCrossing, DepthCrossingOpen,
    DepthDualInclude, DepthDualExclude, DepthCount
};
typedef struct {
    id<MTLDevice> device;
    id<MTLCommandQueue> queue;
    id<MTLLibrary> library;
    id<MTLBuffer> vertices, nodes, counters;
    id<MTLTexture> layers[2];
    bool sorting;
    // Zero is reserved for snapshots. Up to three UI submissions can
    // overlap the next render. Each view shares its target's storage.
    id<MTLTexture> output[5], view[5], beam, depth, accum, white, receiver;
    id<MTLRenderPipelineState> crt;
    NSMutableDictionary *pipelines, *previous, *current;
    NSMutableArray *textures, *generate;
    uint64_t packRevision;
    NSUInteger hdBytes;
    id<MTLSamplerState> samplers[SamplerCount];
    id<MTLDepthStencilState> depths[DepthCount];
    uint32_t uploads, folds;
} Renderer;

static id<MTLTexture> texture(Renderer *r, uint32_t w, uint32_t h, MTLPixelFormat format,
                              MTLStorageMode storage, MTLTextureUsage usage) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:format
        width:w height:h mipmapped:NO];
    d.storageMode = storage;
    d.usage = usage;
    return [r->device newTextureWithDescriptor:d];
}

void bc_metal_close(uint64_t handle) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    if (!r) return;
    @autoreleasepool {
        for (int i = 0; i < SamplerCount; i++) [r->samplers[i] release];
        for (int i = 0; i < DepthCount; i++) [r->depths[i] release];
        [r->pipelines release];
        [r->previous release];
        [r->current release];
        [r->textures release];
        [r->generate release];
        [r->white release];
        [r->receiver release];
        for (int i = 0; i < 5; i++) {
            [r->view[i] release];
            [r->output[i] release];
        }
        [r->beam release];
        [r->crt release];
        [r->accum release];
        [r->depth release];
        [r->vertices release];
        [r->nodes release];
        [r->counters release];
        for (int i = 0; i < 2; ++i) [r->layers[i] release];
        [r->library release];
        [r->queue release];
        [r->device release];
        free(r);
    }
}

// Barycentric coordinates and framebuffer fetch arrive together with the M1.
uint32_t bc_metal_supported(void) {
    @autoreleasepool {
        return [[MTLCreateSystemDefaultDevice() autorelease] supportsFamily:MTLGPUFamilyApple7];
    }
}

uint64_t bc_metal_open(void) {
    @autoreleasepool {
        if (!bc_metal_supported()) return 0;
        Renderer *r = calloc(1, sizeof(*r));
        if (!r) return 0;
        r->device = MTLCreateSystemDefaultDevice();
        r->queue = [r->device newCommandQueue];
        NSError *error = nil;
        r->library = [r->device newLibraryWithSource:shader options:nil error:&error];
        r->white = texture(r, 1, 1, MTLPixelFormatRGBA8Unorm, MTLStorageModeShared, MTLTextureUsageShaderRead);
        if (!r->library || !r->queue || !r->white) {
            if (error) NSLog(@"PVR2 Metal: %@", error);
            bc_metal_close((uintptr_t)r);
            return 0;
        }
        uint32_t white = 0xffffffff;
        [r->white replaceRegion:MTLRegionMake2D(0,0,1,1) mipmapLevel:0 withBytes:&white bytesPerRow:4];
        r->pipelines = [NSMutableDictionary new];
        r->previous = [NSMutableDictionary new];
        r->current = [NSMutableDictionary new];
        r->textures = [NSMutableArray new];
        r->generate = [NSMutableArray new];
        return (uintptr_t)r;
    }
}

void bc_metal_begin(uint64_t handle, uint64_t revision) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    // Keep two scenes. Never reuse a previous pack or a chain whose
    // generation was interrupted by an aborted render.
    if (revision != r->packRevision || r->generate.count) {
        [r->current removeAllObjects];
        [r->generate removeAllObjects];
        r->packRevision = revision;
    }
    r->hdBytes = 0;
    [r->textures removeAllObjects];
    [r->previous removeAllObjects];
    NSMutableDictionary *empty = r->previous;
    r->previous = r->current;
    r->current = empty;
    r->uploads = r->folds = 0;
    r->sorting = false;
}

uint32_t bc_metal_sorted(uint64_t handle) {
    return ((Renderer *)(uintptr_t)handle)->sorting;
}

uint32_t bc_metal_uploads(uint64_t handle) {
    return ((Renderer *)(uintptr_t)handle)->uploads;
}

// Two-volume mask folds in this frame, a measure of redundant masking.
uint32_t bc_metal_folds(uint64_t handle) {
    return ((Renderer *)(uintptr_t)handle)->folds;
}

// Bytes held for spilled translucent layers.
uint64_t bc_metal_spill(uint64_t handle) {
    return ((Renderer *)(uintptr_t)handle)->nodes.length;
}

uint32_t bc_metal_texture(uint64_t handle, uint64_t hash, uint32_t w, uint32_t h, uint32_t levels,
                          const uint8_t *pixels, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        if (!w || !h || w > 1024 || h > 1024 || length != w * h * 4) return 0;
        if (!levels || levels > 11 || (1u << (levels - 1)) > MAX(w,h)) return 0;
        NSNumber *key = @(hash);
        id<MTLTexture> t = r->previous[key] ?: r->current[key];
        bool upload = !t || t.width != w || t.height != h || t.mipmapLevelCount != levels;
        if (upload) {
            MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                width:w height:h mipmapped:NO];
            d.mipmapLevelCount = levels;
            d.storageMode = MTLStorageModeShared;
            d.usage = MTLTextureUsageShaderRead;
            t = [[r->device newTextureWithDescriptor:d] autorelease];
            if (!t) return 0;
            [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:pixels bytesPerRow:w*4];
            r->uploads++;
        }
        r->current[key] = t;
        [r->textures addObject:t];
        return upload ? 2 : 1;
    }
}

// Original textures use NSNumber keys. Keep replacements distinct even
// when an artist supplies a texture with the guest's exact dimensions.
static NSData *hdKey(uint64_t hash) {
    return [NSData dataWithBytes:&hash length:sizeof(hash)];
}

// Return -1 for a miss, 0 for a rejected override, or the number of
// levels bound. Remember bad PNGs so a paused or live frame can fall
// back without repeatedly opening the same corrupt file. NSNumber holds the
// size of an image that did not fit, to try again only when it might.
enum { MaxHDBytes = 256 << 20 };

static MTLTextureDescriptor *hdDescriptor(uint32_t w, uint32_t h) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
        width:w height:h mipmapped:YES];
    d.storageMode = MTLStorageModeShared;
    d.usage = MTLTextureUsageShaderRead;
    return d;
}

int32_t bc_metal_hd_cached(uint64_t handle, uint64_t hash) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        NSData *key = hdKey(hash);
        id value = r->current[key] ?: r->previous[key];
        if (!value) return -1;
        if (value == [NSNull null]) {
            r->current[key] = value;
            return 0;
        }
        if ([value isKindOfClass:[NSNumber class]]) {
            if (r->hdBytes + [value unsignedIntegerValue] <= MaxHDBytes) return -1;
            r->current[key] = value;
            return 0;
        }
        id<MTLTexture> t = value;
        if (!r->current[key]) {
            if (r->hdBytes + t.allocatedSize > MaxHDBytes) return 0;
            r->hdBytes += t.allocatedSize;
            r->current[key] = t;
        }
        [r->textures addObject:t];
        return (int32_t)t.mipmapLevelCount;
    }
}

// Decide from the PNG header alone. Decoding an image that cannot be bound
// costs up to 64 MB and a visible stall.
uint32_t bc_metal_hd_fits(uint64_t handle, uint64_t hash, uint32_t w, uint32_t h) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        if (!w || !h || w > 4096 || h > 4096) return 0;
        NSUInteger bytes = [r->device heapTextureSizeAndAlignWithDescriptor:hdDescriptor(w, h)].size;
        if (r->hdBytes + bytes <= MaxHDBytes) return 1;
        r->current[hdKey(hash)] = @(bytes);
        return 0;
    }
}

uint32_t bc_metal_hd_texture(uint64_t handle, uint64_t hash, uint32_t w, uint32_t h,
                             const uint8_t *pixels, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        NSData *key = hdKey(hash);
        if (!w || !h || w > 4096 || h > 4096 || length != w * h * 4) {
            r->current[key] = [NSNull null];
            return 0;
        }
        id<MTLTexture> t = [[r->device newTextureWithDescriptor:hdDescriptor(w, h)] autorelease];
        if (!t || r->hdBytes + t.allocatedSize > MaxHDBytes) {
            // Metal can round up past the estimate. Do not decode again.
            r->current[key] = t ? (id)@(t.allocatedSize) : (id)[NSNull null];
            return 0;
        }
        [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:pixels bytesPerRow:w*4];
        if (t.mipmapLevelCount > 1) [r->generate addObject:t];
        r->hdBytes += t.allocatedSize;
        r->current[key] = t;
        [r->textures addObject:t];
        r->uploads++;
        return (uint32_t)t.mipmapLevelCount;
    }
}

uint32_t bc_metal_levels(uint64_t handle, uint32_t index) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    if (index >= r->textures.count) return 0;
    id<MTLTexture> t = r->textures[index];
    return (uint32_t)t.mipmapLevelCount;
}

uint32_t bc_metal_mip(uint64_t handle, uint32_t level, const uint8_t *pixels, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        id<MTLTexture> t = r->textures.lastObject;
        if (!level || level >= t.mipmapLevelCount) return 0;
        NSUInteger w = MAX(1u, t.width >> level), h = MAX(1u, t.height >> level);
        if (length != w * h * 4) return 0;
        [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:level withBytes:pixels bytesPerRow:w*4];
        return 1;
    }
}

static MTLSamplerAddressMode addressMode(uint32_t tsp, uint32_t clamp, uint32_t flip) {
    if (tsp & clamp) return MTLSamplerAddressModeClampToEdge;
    return (tsp & flip) ? MTLSamplerAddressModeMirrorRepeat : MTLSamplerAddressModeRepeat;
}

static id<MTLSamplerState> sampler(Renderer *r, const Draw *draw) {
    uint32_t tsp = draw->tsp;
    bool aniso = draw->aniso == 16;
    bool linear = tsp & 0x6000;
    unsigned key = ((tsp >> 15) & 15) | (aniso ? 32 : linear ? 16 : 0);
    if (!r->samplers[key]) {
        MTLSamplerDescriptor *d = [MTLSamplerDescriptor new];
        d.sAddressMode = addressMode(tsp, 0x10000, 0x40000);
        d.tAddressMode = addressMode(tsp, 0x8000, 0x20000);
        d.minFilter = d.magFilter = linear ? MTLSamplerMinMagFilterLinear : MTLSamplerMinMagFilterNearest;
        d.mipFilter = aniso ? MTLSamplerMipFilterLinear : MTLSamplerMipFilterNearest;
        d.maxAnisotropy = aniso ? 16 : 1;
        r->samplers[key] = [r->device newSamplerStateWithDescriptor:d];
        [d release];
    }
    return r->samplers[key];
}

enum Pass { Surface, Volume, Shadow, Fold, Gather, Sort, Receiver, Crossing };
static id<MTLDepthStencilState> depthState(Renderer *r, enum DepthKind kind, uint32_t isp, bool stencil) {
    unsigned mode = isp >> 29;
    bool write = !(isp & 0x04000000);
    bool surface = kind == DepthSurface || kind == DepthOutside || kind == DepthInside;
    unsigned key = kind + (surface ? mode + 8 * write + 16 * (kind == DepthSurface && stencil) : 0);
    if (!r->depths[key]) {
        MTLDepthStencilDescriptor *d = [MTLDepthStencilDescriptor new];
        // Metal's eight comparison codes have the same order as ISP.
        bool vol = kind == DepthVolume || kind == DepthVolumeOpen;
        d.depthCompareFunction = surface ? (MTLCompareFunction)mode :
            vol ? MTLCompareFunctionGreaterEqual : MTLCompareFunctionAlways;
        d.depthWriteEnabled = surface && write;
        if (stencil) {
            MTLStencilDescriptor *s = [MTLStencilDescriptor new];
            if (kind == DepthSurface) {
                s.readMask = 7; s.writeMask = 7;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationReplace;
            } else if (kind == DepthOutside || kind == DepthInside) {
                s.readMask = 8; s.writeMask = 1;
                s.stencilCompareFunction = kind == DepthOutside ? MTLCompareFunctionEqual : MTLCompareFunctionNotEqual;
                // Only a surviving, shaded sample replaces a shadow receiver.
                s.depthStencilPassOperation = MTLStencilOperationZero;
            } else if (kind == DepthReceiver) {
                s.writeMask = 10;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationZero;
            } else if (kind == DepthVolume || kind == DepthCrossing) {
                s.readMask = 7; s.writeMask = 2;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationInvert;
            } else if (kind == DepthVolumeOpen || kind == DepthCrossingOpen) {
                s.readMask = 7; s.writeMask = 2;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationReplace;
            } else if (kind == DepthDualInclude || kind == DepthDualExclude) {
                s.readMask = 2; s.writeMask = 8;
                s.stencilCompareFunction = MTLCompareFunctionEqual;
                s.depthStencilPassOperation = kind == DepthDualInclude ? MTLStencilOperationReplace : MTLStencilOperationZero;
            } else if (kind == DepthFoldInclude) {
                s.readMask = 3; s.writeMask = 4;
                s.stencilCompareFunction = MTLCompareFunctionEqual;
                s.depthStencilPassOperation = MTLStencilOperationReplace;
            } else if (kind == DepthFoldExclude) {
                s.readMask = 3; s.writeMask = 6;
                s.stencilCompareFunction = MTLCompareFunctionEqual;
                s.depthStencilPassOperation = MTLStencilOperationZero;
            } else if (kind == DepthClearParity) {
                s.readMask = 2; s.writeMask = 2;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationZero;
            } else {
                s.readMask = 5; s.writeMask = 7;
                s.stencilCompareFunction = MTLCompareFunctionEqual;
                s.depthStencilPassOperation = MTLStencilOperationZero;
                s.stencilFailureOperation = MTLStencilOperationZero;
            }
            d.frontFaceStencil = d.backFaceStencil = s;
            [s release];
        }
        r->depths[key] = [r->device newDepthStencilStateWithDescriptor:d];
        [d release];
    }
    return r->depths[key];
}

static MTLBlendFactor blend(unsigned code, bool src, bool alpha) {
    switch (code) {
        case 0: return MTLBlendFactorZero;
        case 1: return MTLBlendFactorOne;
        case 2:
            if (alpha) return src ? MTLBlendFactorDestinationAlpha : MTLBlendFactorSourceAlpha;
            return src ? MTLBlendFactorDestinationColor : MTLBlendFactorSourceColor;
        case 3:
            if (alpha) return src ? MTLBlendFactorOneMinusDestinationAlpha : MTLBlendFactorOneMinusSourceAlpha;
            return src ? MTLBlendFactorOneMinusDestinationColor : MTLBlendFactorOneMinusSourceColor;
        case 4: return MTLBlendFactorSourceAlpha;
        case 5: return MTLBlendFactorOneMinusSourceAlpha;
        case 6: return MTLBlendFactorDestinationAlpha;
        default: return MTLBlendFactorOneMinusDestinationAlpha;
    }
}

static id<MTLRenderPipelineState> pipeline(Renderer *r, enum Pass pass, bool translucent,
                                           uint32_t tsp, bool accum, bool stencil, bool wire) {
    wire = wire && pass == Surface;
    if (wire) translucent = false;
    unsigned key = ((r->receiver != nil) << 16) | (r->sorting << 15) | (wire << 14) | (translucent ? (tsp >> 24) | 256 : 0) | (accum << 9) | (stencil << 10) | (pass << 11);
    id<MTLRenderPipelineState> state = r->pipelines[@(key)];
    if (state) return state;
    bool dst = translucent && (tsp & 0x01000000);
    bool src = translucent && (tsp & 0x02000000);
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    bool fullscreen = pass == Shadow || pass == Fold || pass == Sort;
    d.vertexFunction = [[r->library newFunctionWithName:fullscreen ? @"fullscreen" : @"project"] autorelease];
    NSString *name = pass == Receiver ? @"receiverDepth" : pass == Crossing ? @"crossing" :
        pass == Gather ? @"gather" : pass == Sort ? @"sortedColor" :
        fullscreen ? @"attenuate" : wire ? @"outline" : dst ? @"accumulate" : src ? @"resolve" : @"primary";
    d.fragmentFunction = [[r->library newFunctionWithName:name] autorelease];
    d.depthAttachmentPixelFormat = r->depth.pixelFormat;
    if (stencil) d.stencilAttachmentPixelFormat = r->depth.pixelFormat;
    d.colorAttachments[0].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (accum) d.colorAttachments[1].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (r->sorting) {
        for (unsigned i = 2; i < 4; ++i) {
            d.colorAttachments[i].pixelFormat = MTLPixelFormatRGBA32Uint;
            if (pass != Gather) d.colorAttachments[i].writeMask = MTLColorWriteMaskNone;
        }
    }
    if (r->receiver) {
        d.colorAttachments[4].pixelFormat = MTLPixelFormatR32Float;
        if (pass != Receiver) d.colorAttachments[4].writeMask = MTLColorWriteMaskNone;
    }
    if (dst || pass == Gather || pass == Volume || pass == Fold || pass == Receiver || pass == Crossing) d.colorAttachments[0].writeMask = MTLColorWriteMaskNone;
    if (accum && !dst && !wire) d.colorAttachments[1].writeMask = MTLColorWriteMaskNone;
    if (translucent) {
        MTLRenderPipelineColorAttachmentDescriptor *target = d.colorAttachments[dst ? 1 : 0];
        unsigned a = tsp >> 29, b = (tsp >> 26) & 7;
        target.blendingEnabled = YES;
        target.sourceRGBBlendFactor = blend(a, true, false);
        target.destinationRGBBlendFactor = blend(b, false, false);
        target.sourceAlphaBlendFactor = blend(a, true, true);
        target.destinationAlphaBlendFactor = blend(b, false, true);
    }
    NSError *error = nil;
    state = [r->device newRenderPipelineStateWithDescriptor:d error:&error];
    [d release];
    if (!state) { NSLog(@"PVR2 Metal pipeline: %@", error); return nil; }
    r->pipelines[@(key)] = state;
    [state release];
    return state;
}

static bool targets(Renderer *r, uint32_t w, uint32_t h, uint32_t outW, uint32_t outH,
                    bool accum, bool stencil, bool dual, bool crt, uint32_t slot) {
    MTLTextureUsage usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
    // Drop every target of another size, not just this one. Idle 4x targets
    // would otherwise keep 26 MB each. The UI retains whatever it still shows.
    for (int i = 0; i < 5; i++) {
        if (!r->output[i] || (r->output[i].width == outW && r->output[i].height == outH)) continue;
        [r->view[i] release];
        r->view[i] = nil;
        [r->output[i] release];
        r->output[i] = nil;
    }
    if (!r->output[slot])
        r->output[slot] = texture(r, outW, outH, MTLPixelFormatRGBA8Unorm, MTLStorageModeShared,
                                  usage | MTLTextureUsagePixelFormatView);
    if (!r->output[slot]) return false;
    if (slot && !r->view[slot]) {
        // Match upload_image's sRGB decoding. Alpha participates in guest
        // blending but scanout is opaque, without touching the RGB bytes.
        MTLTextureSwizzleChannels swizzle = MTLTextureSwizzleChannelsMake(
            MTLTextureSwizzleRed, MTLTextureSwizzleGreen, MTLTextureSwizzleBlue, MTLTextureSwizzleOne);
        r->view[slot] = [r->output[slot] newTextureViewWithPixelFormat:MTLPixelFormatRGBA8Unorm_sRGB
            textureType:MTLTextureType2D levels:NSMakeRange(0, 1) slices:NSMakeRange(0, 1) swizzle:swizzle];
        if (!r->view[slot]) return false;
    }
    if (!crt || r->beam.width != w || r->beam.height != h) {
        [r->beam release];
        r->beam = nil;
        if (crt) r->beam = texture(r, w, h, MTLPixelFormatRGBA8Unorm, MTLStorageModeShared, usage);
    }
    if (!dual || r->receiver.width != w || r->receiver.height != h) {
        [r->receiver release];
        r->receiver = dual ? texture(r, w, h, MTLPixelFormatR32Float, MTLStorageModeMemoryless, MTLTextureUsageRenderTarget) : nil;
        if (dual && !r->receiver) return false;
    }
    MTLPixelFormat format = stencil ? MTLPixelFormatDepth32Float_Stencil8 : MTLPixelFormatDepth32Float;
    if (r->depth.width != w || r->depth.height != h || r->depth.pixelFormat != format) {
        [r->depth release];
        r->depth = texture(r, w, h, format, MTLStorageModePrivate, MTLTextureUsageRenderTarget);
    }
    // The sorter's spill pool alone reaches 128 MiB. Do not keep it at an old
    // size for a scene that no longer sorts.
    if (r->layers[0] && (r->layers[0].width != w || r->layers[0].height != h)) {
        [r->nodes release];
        r->nodes = nil;
        for (int i = 0; i < 2; ++i) {
            [r->layers[i] release];
            r->layers[i] = nil;
        }
    }
    if (r->accum && (r->accum.width != w || r->accum.height != h)) {
        [r->accum release];
        r->accum = nil;
    }
    if (accum && !r->accum) {
        r->accum = texture(r, w, h, MTLPixelFormatRGBA8Unorm, MTLStorageModePrivate, MTLTextureUsageRenderTarget);
    }
    return (!crt || r->beam) && r->depth && (!accum || r->accum);
}

static bool phosphorPass(Renderer *r, id<MTLCommandBuffer> cmd, id<MTLTexture> output) {
    if (!r->crt) {
        MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
        d.vertexFunction = [[r->library newFunctionWithName:@"fullscreen"] autorelease];
        d.fragmentFunction = [[r->library newFunctionWithName:@"phosphor"] autorelease];
        d.colorAttachments[0].pixelFormat = MTLPixelFormatRGBA8Unorm;
        NSError *error = nil;
        r->crt = [r->device newRenderPipelineStateWithDescriptor:d error:&error];
        [d release];
        if (!r->crt) { NSLog(@"PVR2 CRT pipeline: %@", error); return false; }
    }
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = output;
    pass.colorAttachments[0].loadAction = MTLLoadActionDontCare;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    if (!enc) return false;
    [enc setRenderPipelineState:r->crt];
    [enc setFragmentTexture:r->beam atIndex:0];
    float size[2] = {output.width, output.height};
    [enc setFragmentBytes:size length:sizeof(size) atIndex:0];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [enc endEncoding];
    return true;
}

static bool foldVolume(Renderer *r, id<MTLRenderCommandEncoder> enc, bool accum, bool exclude, bool dual) {
    id<MTLRenderPipelineState> p = pipeline(r, Fold, false, 0, accum, true, false);
    enum DepthKind kind = dual ? (exclude ? DepthDualExclude : DepthDualInclude) :
                                 (exclude ? DepthFoldExclude : DepthFoldInclude);
    id<MTLDepthStencilState> fold = depthState(r, kind, 0, true);
    id<MTLDepthStencilState> clear = depthState(r, DepthClearParity, 0, true);
    if (!p || !fold || !clear) return false;
    r->folds += dual;
    [enc setRenderPipelineState:p];
    [enc setCullMode:MTLCullModeNone];
    [enc setDepthStencilState:fold];
    [enc setStencilReferenceValue:dual ? 10 : (exclude ? 3 : 7)];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [enc setDepthStencilState:clear];
    [enc setStencilReferenceValue:0];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    return true;
}

static bool shadowPass(Renderer *r, id<MTLRenderCommandEncoder> enc, bool accum) {
    id<MTLRenderPipelineState> p = pipeline(r, Shadow, false, 0, accum, true, false);
    id<MTLDepthStencilState> depth = depthState(r, DepthShadow, 0, true);
    if (!p || !depth) return false;
    [enc setRenderPipelineState:p];
    [enc setDepthStencilState:depth];
    [enc setStencilReferenceValue:5];
    [enc setCullMode:MTLCullModeNone];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    return true;
}

enum { VertexFloats = 13, TriangleFloats = 3 * VertexFloats };

static void geometry(id<MTLRenderCommandEncoder> enc, const Draw *d) {
    unsigned cull = (d->isp >> 27) & 3;
    [enc setCullMode:cull == 2 ? MTLCullModeBack : cull == 3 ? MTLCullModeFront : MTLCullModeNone];
    [enc setFragmentBytes:d length:sizeof(*d) atIndex:1];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:d->first vertexCount:d->count];
}

// Pixels a call can cover, widened by the rasterizer's snapping. Vertices
// have been sanitized, but can still lie far outside the picture.
static MTLScissorRect bounds(Renderer *r, const Screen *s, const Draw *d) {
    const float *v = (const float *)r->vertices.contents + (size_t)d->first * VertexFloats;
    float x0 = INFINITY, y0 = INFINITY, x1 = -INFINITY, y1 = -INFINITY;
    for (uint32_t i = 0; i < d->count; ++i, v += VertexFloats) {
        x0 = fminf(x0, v[0]); x1 = fmaxf(x1, v[0]);
        y0 = fminf(y0, v[1]); y1 = fmaxf(y1, v[1]);
    }
    float w = r->depth.width, h = r->depth.height;
    x0 = fminf(fmaxf(floorf((x0 + s->inset) / s->pixelW) - 1.f, 0.f), w);
    y0 = fminf(fmaxf(floorf(y0 / s->pixelH) - 1.f, 0.f), h);
    x1 = fminf(fmaxf(ceilf((x1 + s->inset) / s->pixelW) + 1.f, x0), w);
    y1 = fminf(fmaxf(ceilf(y1 / s->pixelH) + 1.f, y0), h);
    return (MTLScissorRect){x0, y0, x1 - x0, y1 - y0};
}

static bool overlaps(MTLScissorRect a, MTLScissorRect b) {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// ISP order places each modifier list after its receivers. Replay that
// list once per pair against tile-local receiver Z, even with Z writes off.
// Coplanar strips can share a pair. A debugger prefix may omit the list.
// A character is thousands of small pairs. Confine each to its own pixels
// and to the volumes over them, or every fold would cover the whole screen.
static bool dualMask(Renderer *r, id<MTLRenderCommandEncoder> enc, const Screen *s, const Draw *receiver,
                     const Draw *volumes, const MTLScissorRect *boxes, size_t count, bool accum) {
    MTLScissorRect box = bounds(r, s, receiver);
    if (!box.width || !box.height) return true;
    id<MTLRenderPipelineState> pre = pipeline(r, Receiver, false, 0, accum, true, false);
    id<MTLDepthStencilState> reset = depthState(r, DepthReceiver, 0, true);
    if (!pre || !reset) return false;
    [enc setScissorRect:box];
    [enc setRenderPipelineState:pre];
    [enc setDepthStencilState:reset];
    geometry(enc, receiver);
    id<MTLRenderPipelineState> cross = pipeline(r, Crossing, false, 0, accum, true, false);
    if (!cross) return false;
    bool crossed = false;
    for (size_t i = 0; i < count; ++i) {
        const Draw *v = volumes + i;
        unsigned mode = v->isp >> 29;
        if (overlaps(box, boxes[i])) {
            bool open = !(v->pcw & 64) && mode != 0;
            id<MTLDepthStencilState> depth = depthState(r, open ? DepthCrossingOpen : DepthCrossing, 0, true);
            if (!depth) return false;
            [enc setRenderPipelineState:cross];
            [enc setDepthStencilState:depth];
            [enc setStencilReferenceValue:2];
            geometry(enc, v);
            crossed = true;
        }
        // Without a crossing there is no parity to fold or clear.
        if (crossed && (mode || i + 1 == count)) {
            if (!foldVolume(r, enc, accum, mode == 2, true)) return false;
            crossed = false;
        }
    }
    [enc setScissorRect:(MTLScissorRect){0, 0, r->depth.width, r->depth.height}];
    return true;
}

static bool encode(Renderer *r, id<MTLRenderCommandEncoder> enc, const Screen *s,
                   const Draw *draws, size_t n, bool accum, bool stencil) {
    [enc setVertexBuffer:r->vertices offset:0 atIndex:0];
    [enc setVertexBytes:s length:sizeof(*s) atIndex:1];
    [enc setFragmentBytes:s length:sizeof(*s) atIndex:0];
    // Guest Y points down. Positive signed area is clockwise in the viewport.
    [enc setFrontFacingWinding:MTLWindingClockwise];
    if (r->sorting) {
        [enc setFragmentBuffer:r->nodes offset:0 atIndex:2];
        [enc setFragmentBuffer:r->counters offset:0 atIndex:3];
    }
    const Draw *volumes[2] = {NULL, NULL};
    size_t counts[2] = {0, 0};
    MTLScissorRect *boxes[2] = {NULL, NULL};
    if (r->receiver) {
        for (size_t i = 0; i < n; ++i) {
            if (draws[i].list != 1 && draws[i].list != 3) continue;
            unsigned slot = draws[i].list >> 1;
            if (!counts[slot]) volumes[slot] = draws + i;
            counts[slot]++;
        }
        size_t total = counts[0] + counts[1];
        // Freed with the frame's autorelease pool, whichever way this returns.
        MTLScissorRect *all = total ? [NSMutableData dataWithLength:total * sizeof(*all)].mutableBytes : NULL;
        if (total && !all) return false;
        boxes[0] = all;
        boxes[1] = all + counts[0];
        for (int slot = 0; slot < 2; ++slot)
            for (size_t i = 0; i < counts[slot]; ++i) boxes[slot][i] = bounds(r, s, volumes[slot] + i);
    }
    bool translucentLists = false;
    bool pendingVolume = false;
    for (size_t i = 0; i < n; i++) {
        const Draw *d = draws + i;
        if (stencil && !translucentLists && (d->list == 2 || d->list == 3)) {
            if (pendingVolume) {
                if (!foldVolume(r, enc, accum, false, false)) return false;
                pendingVolume = false;
            }
            if (!shadowPass(r, enc, accum)) return false;
            translucentLists = true;
        }
        enum Pass pass = (d->list & 1) ? Volume : Surface;
        if (pass == Volume && !(s->shadow & 256)) continue;
        if (d->stencilMode == 1) {
            unsigned slot = d->list == 2;
            if (!dualMask(r, enc, s, d, volumes[slot], boxes[slot], counts[slot], accum)) return false;
        }
        unsigned volMode = d->isp >> 29;
        bool openVol = pass == Volume && !(d->pcw & 64) && volMode != 0;
        enum DepthKind dk = pass == Surface ? DepthSurface : (openVol ? DepthVolumeOpen : DepthVolume);
        if (d->stencilMode) dk = d->stencilMode == 1 ? DepthOutside : DepthInside;
        bool gather = r->sorting && d->list == 2;
        if (gather) pass = Gather;
        id<MTLRenderPipelineState> p = pipeline(r, pass, d->list == 2 && !gather, d->tsp, accum, stencil, s->wire);
        // Compare all translucent surfaces to opaque/punch depth only.
        id<MTLDepthStencilState> depth = depthState(r, dk, gather ? d->isp | 0x04000000 : d->isp, stencil && (!gather || d->stencilMode));
        id<MTLSamplerState> smp = sampler(r, d);
        if (!p || !depth || !smp) return false;
        [enc setRenderPipelineState:p];
        [enc setDepthStencilState:depth];
        if (stencil) [enc setStencilReferenceValue:d->stencilMode ? 0 : pass == Volume ? 2 : ((d->pcw >> 7) & 1)];
        [enc setFragmentTexture:d->texture < 0 ? r->white : r->textures[d->texture] atIndex:0];
        [enc setFragmentSamplerState:smp atIndex:0];
        geometry(enc, d);
        if (pass == Volume) {
            if (volMode != 0) {
                if (!foldVolume(r, enc, accum, volMode == 2, false)) return false;
                pendingVolume = false;
            } else {
                pendingVolume = true;
            }
        }
    }
    if (stencil && pendingVolume && !foldVolume(r, enc, accum, false, false)) return false;
    if (!r->sorting) return !stencil || shadowPass(r, enc, accum);
    id<MTLRenderPipelineState> sort = pipeline(r, Sort, false, 0, accum, stencil, false);
    id<MTLDepthStencilState> always = depthState(r, DepthSurface, 0xe4000000, false);
    if (!sort || !always) return false;
    [enc setRenderPipelineState:sort];
    [enc setDepthStencilState:always];
    [enc setCullMode:MTLCullModeNone];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    return true;
}

// Guests submit broken triangles and the software renderer skips them one by
// one. Do the same here, so one bad vertex cannot cost the whole frame.
// Returns the largest reciprocal W left in the scene, at least one.
static float sanitize(float *v, size_t floats) {
    float top = 1.f;
    for (size_t i = 0; i < floats; i += TriangleFloats, v += TriangleFloats) {
        float *b = v + VertexFloats, *c = b + VertexFloats;
        float area = (b[0] - v[0]) * (c[1] - v[1]) - (b[1] - v[1]) * (c[0] - v[0]);
        float z = fmaxf(v[2], fmaxf(b[2], c[2]));
        if (!isfinite(area) || !isfinite(v[2]) || !isfinite(b[2]) || !isfinite(c[2]) || z <= 0) {
            memset(v, 0, TriangleFloats * sizeof(float));
            continue;
        }
        top = fmaxf(z, top);
        for (int k = 3; k < 5; k++)
            if (!isfinite(v[k]) || !isfinite(b[k]) || !isfinite(c[k])) v[k] = b[k] = c[k] = 0;
    }
    return top;
}

// The two tile attachments have no backing store. Spill storage grows
// only with the display, never with guest overdraw, and tops out at 128 MiB.
static bool prepareSort(Renderer *r, uint32_t w, uint32_t h) {
    for (int i = 0; i < 2; ++i) {
        if (r->layers[i].width != w || r->layers[i].height != h) {
            [r->layers[i] release];
            r->layers[i] = texture(r, w, h, MTLPixelFormatRGBA32Uint, MTLStorageModeMemoryless, MTLTextureUsageRenderTarget);
            if (!r->layers[i]) return false;
        }
    }
    size_t bytes = MIN((size_t)w * h * 32, 128u << 20);
    if (r->nodes.length != bytes) {
        [r->nodes release];
        r->nodes = [r->device newBufferWithLength:bytes options:MTLResourceStorageModePrivate];
    }
    if (!r->counters)
        r->counters = [r->device newBufferWithLength:257 * sizeof(uint32_t) options:MTLResourceStorageModeShared];
    if (!r->nodes || !r->counters) return false;
    memset(r->counters.contents, 0, r->counters.length);
    return true;
}

static bool drawScene(Renderer *r, id<MTLCommandBuffer> cmd, id<MTLTexture> color, uint32_t bg,
                      const Screen *s, const Draw *draws, size_t count, bool accum, bool stencil) {
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = color;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = MTLClearColorMake((bg & 255)/255., ((bg>>8)&255)/255.,
        ((bg>>16)&255)/255., (bg>>24)/255.);
    if (accum) {
        pass.colorAttachments[1].texture = r->accum;
        pass.colorAttachments[1].loadAction = MTLLoadActionClear;
        pass.colorAttachments[1].clearColor = MTLClearColorMake(0,0,0,0);
        pass.colorAttachments[1].storeAction = MTLStoreActionDontCare;
    }
    if (r->sorting) {
        for (int i = 0; i < 2; ++i) {
            pass.colorAttachments[2+i].texture = r->layers[i];
            pass.colorAttachments[2+i].loadAction = MTLLoadActionClear;
            pass.colorAttachments[2+i].storeAction = MTLStoreActionDontCare;
            pass.colorAttachments[2+i].clearColor = MTLClearColorMake(0,0,0,0);
        }
    }
    if (r->receiver) {
        pass.colorAttachments[4].texture = r->receiver;
        pass.colorAttachments[4].loadAction = MTLLoadActionClear;
        pass.colorAttachments[4].storeAction = MTLStoreActionDontCare;
    }
    pass.depthAttachment.texture = r->depth;
    pass.depthAttachment.loadAction = MTLLoadActionClear;
    pass.depthAttachment.clearDepth = 0;
    pass.depthAttachment.storeAction = MTLStoreActionDontCare;
    if (stencil) {
        pass.stencilAttachment.texture = r->depth;
        pass.stencilAttachment.loadAction = MTLLoadActionClear;
        pass.stencilAttachment.clearStencil = 0;
        pass.stencilAttachment.storeAction = MTLStoreActionDontCare;
    }
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    if (!enc) return 0;
    bool ok = encode(r, enc, s, draws, count, accum, stencil);
    [enc endEncoding];
    return ok;
}

// Borrowed only for the immediate bind_external call. The UI retains the view.
uint64_t bc_metal_view(uint64_t handle, uint32_t slot) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    return r && slot < 5 ? (uintptr_t)r->view[slot] : 0;
}

// GPU completion is synchronous before bind_external. The UI only
// samples this shared texture, so a shot needs no new render or blit.
uint32_t bc_metal_readback(uint64_t handle, uint32_t slot, uint32_t w, uint32_t h,
                           uint8_t *out, size_t length) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    if (!r || slot >= 5 || !w || !h || !out || length != (size_t)w * h * 4) return 0;
    @autoreleasepool {
        id<MTLTexture> target = r->output[slot];
        if (target.width != w || target.height != h) return 0;
        [target getBytes:out bytesPerRow:w*4 fromRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0];
        for (size_t i = 3; i < length; i += 4) out[i] = 255;
        return 1;
    }
}

// The CRT pass runs when crtW and crtH are set, and draws at that size.
uint32_t bc_metal_render(uint64_t handle, uint32_t w, uint32_t h, float logicalW, float logicalH,
                         float inset, uint32_t bg, uint32_t shadow, uint32_t wire, uint32_t autosort, uint32_t crtW, uint32_t crtH, uint32_t slot,
                         const uint8_t *direct, size_t directLength,
                         const float *vertices, size_t floats, const Draw *draws, size_t count,
                         uint32_t fogRam, uint32_t fogVert, uint32_t clampMin, uint32_t clampMax,
                         float fogDensity, const uint32_t *fogTable, size_t fogCount,
                         uint8_t *out, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        bool crt = crtW && crtH;
        uint32_t outW = crt ? crtW : w, outH = crt ? crtH : h;
        if (!w || !h || w > 3416 || h > 1920 || outW > 8192 || outH > 8192 || slot >= 5 ||
            (!slot && length != outW * outH * 4) || (directLength && directLength != w * h * 4) ||
            fogCount != 128 || floats % TriangleFloats || floats > 262144 * TriangleFloats || count > 262144) return 0;
        // The wireframe shader is bound to both color targets.
        bool accum = wire, stencil = false, dual = false, trans = false, transVolume = false;
        for (size_t i = 0; i < count; i++) {
            const Draw *d = draws + i;
            if (d->first % 3 || d->count % 3 || (size_t)d->first + d->count > floats / VertexFloats ||
                (d->texture >= 0 && (size_t)d->texture >= r->textures.count)) return 0;
            if (d->stencilMode > 2) return 0;
            if (d->stencilMode) dual = stencil = true;
            if (d->list == 2) trans = true;
            if (d->list == 3 && (shadow & 256)) transVolume = true;
            if (d->list == 2 && (d->tsp & 0x03000000)) accum = true;
            if ((d->list & 1) && (shadow & 256)) stencil = true;
        }
        r->sorting = autosort && trans && !wire && !transVolume && !directLength && prepareSort(r, w, h);
        if (!targets(r, w, h, outW, outH, accum && !r->sorting, stencil, dual, crt, slot)) return 0;
        Screen s = {logicalW, logicalH, inset, 1.f, logicalW / w, logicalH / h, shadow, wire,
                    fogRam, fogVert, clampMin, clampMax, fogDensity, {0}, (uint32_t)(r->nodes.length / 16)};
        memcpy(s.fogTable, fogTable, sizeof(s.fogTable));
        size_t bytes = floats * sizeof(float);
        if (bytes > r->vertices.length) {
            [r->vertices release];
            r->vertices = [r->device newBufferWithLength:(bytes + 65535) & ~(size_t)65535
                options:MTLResourceStorageModeShared];
            if (!r->vertices) return 0;
        }
        if (bytes) {
            memcpy(r->vertices.contents, vertices, bytes);
            s.maxInvW = sanitize(r->vertices.contents, floats);
        }
        id<MTLTexture> color = crt ? r->beam : r->output[slot];
        for (;;) {
            id<MTLCommandBuffer> cmd = [r->queue commandBuffer];
            // One blit pass for all new images, ordered before the first
            // draw on the same command buffer. OIT replay reuses the chain.
            if (r->generate.count) {
                id<MTLBlitCommandEncoder> blit = [cmd blitCommandEncoder];
                if (!blit) return 0;
                for (id<MTLTexture> t in r->generate) [blit generateMipmapsForTexture:t];
                [blit endEncoding];
            }
            if (directLength) {
                [color replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:direct bytesPerRow:w*4];
            } else if (!drawScene(r, cmd, color, bg, &s, draws, count, accum && !r->sorting, stencil)) return 0;
            if (crt && !phosphorPass(r, cmd, r->output[slot])) return 0;
            [cmd commit];
            [cmd waitUntilCompleted];
            if (cmd.status != MTLCommandBufferStatusCompleted) return 0;
            [r->generate removeAllObjects];
            if (!r->sorting || !((uint32_t *)r->counters.contents)[256]) break;
            // Overflow invalidates this frame only. Replay the entire original
            // stream with hardware blending before exposing any pixels to UI.
            r->sorting = false;
            if (!targets(r, w, h, outW, outH, accum, stencil, dual, crt, slot)) return 0;
        }
        return slot ? 1 : bc_metal_readback(handle, 0, outW, outH, out, length);
    }
}
