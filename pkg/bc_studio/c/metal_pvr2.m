// No pointer into Blood memory outlives its call. PVR2 finishes before
// handoff. The UI may still be reading older targets on its own queue.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <math.h>
#include <stdint.h>

typedef struct {
    uint32_t first, count, list, isp, tsp, pcw;
    int32_t texture;
    uint32_t cutoff, x0, y0, x1, y1;
} Draw;
_Static_assert(sizeof(Draw) == 48, "MetalDraw ABI");

typedef struct {
    float logicalW, logicalH, inset, maxInvW;
    float pixelW, pixelH;
    uint32_t shadow, wire;
    uint32_t fogRam, fogVert, clampMin, clampMax;
    float fogDensity;
    uint32_t fogTable[128];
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
    };
    struct Draw {
        uint first, count, list, isp, tsp, pcw;
        int texture;
        uint cutoff, x0, y0, x1, y1;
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

    inline float4 shade(Interpolants v, constant Screen &s, constant Draw &d,
                        texture2d<float> tex, sampler smp) {
        uint mode = (d.pcw >> 16) & 3;
        if (mode >= 2) {
            float2 p = v.pos.xy * float2(s.pixelW, s.pixelH) - float2(s.inset, 0);
            bool inside = p.x >= d.x0 && p.y >= d.y0 && p.x < d.x1 && p.y < d.y1;
            if (inside != (mode == 2)) discard_fragment();
        }
        if (d.list & 1) return float4(0);
        float4 c = v.color;
        if (!(d.tsp & 0x100000)) c.a = 1;
        uint fog = (d.tsp >> 22) & 3;
        if (fog == 3) c = float4(argb(s.fogRam).rgb, fogFactor(v.invW, s));
        if (d.texture >= 0) {
            float4 t = tex.sample(smp, clamp(v.uv, -65536.f, 65536.f));
            if (d.tsp & 0x80000) t.a = 1;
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

typedef struct {
    id<MTLDevice> device;
    id<MTLCommandQueue> queue;
    id<MTLLibrary> library;
    id<MTLBuffer> vertices;
    // Zero is reserved for snapshots. Up to three UI submissions can
    // overlap the next render. Each view shares its target's storage.
    id<MTLTexture> output[5], view[5], beam, depth, accum, white;
    id<MTLRenderPipelineState> crt;
    NSMutableDictionary *pipelines, *previous, *current;
    NSMutableArray *textures;
    id<MTLSamplerState> samplers[32];
    id<MTLDepthStencilState> depths[38];
    uint32_t uploads;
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
        for (int i = 0; i < 32; i++) [r->samplers[i] release];
        for (int i = 0; i < 38; i++) [r->depths[i] release];
        [r->pipelines release];
        [r->previous release];
        [r->current release];
        [r->textures release];
        [r->white release];
        for (int i = 0; i < 5; i++) {
            [r->view[i] release];
            [r->output[i] release];
        }
        [r->beam release];
        [r->crt release];
        [r->accum release];
        [r->depth release];
        [r->vertices release];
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
        return (uintptr_t)r;
    }
}

void bc_metal_begin(uint64_t handle) {
    Renderer *r = (Renderer *)(uintptr_t)handle;
    // Keep at most two scenes (each bounded by the runtime at 128 MiB).
    [r->textures removeAllObjects];
    [r->previous removeAllObjects];
    NSMutableDictionary *empty = r->previous;
    r->previous = r->current;
    r->current = empty;
    r->uploads = 0;
}

uint32_t bc_metal_uploads(uint64_t handle) {
    return ((Renderer *)(uintptr_t)handle)->uploads;
}

uint32_t bc_metal_texture(uint64_t handle, uint64_t hash, uint32_t w, uint32_t h,
                          const uint8_t *pixels, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        if (!w || !h || w > 1024 || h > 1024 || length != w * h * 4) return 0;
        NSNumber *key = @(hash);
        id<MTLTexture> t = r->previous[key] ?: r->current[key];
        if (!t || t.width != w || t.height != h) {
            t = [texture(r, w, h, MTLPixelFormatRGBA8Unorm, MTLStorageModeShared, MTLTextureUsageShaderRead) autorelease];
            if (!t) return 0;
            [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:pixels bytesPerRow:w*4];
            r->uploads++;
        }
        r->current[key] = t;
        [r->textures addObject:t];
        return 1;
    }
}

static MTLSamplerAddressMode addressMode(uint32_t tsp, uint32_t clamp, uint32_t flip) {
    if (tsp & clamp) return MTLSamplerAddressModeClampToEdge;
    return (tsp & flip) ? MTLSamplerAddressModeMirrorRepeat : MTLSamplerAddressModeRepeat;
}

static id<MTLSamplerState> sampler(Renderer *r, uint32_t tsp) {
    unsigned key = ((tsp >> 15) & 15) | ((tsp & 0x6000) ? 16 : 0);
    if (!r->samplers[key]) {
        MTLSamplerDescriptor *d = [MTLSamplerDescriptor new];
        d.sAddressMode = addressMode(tsp, 0x10000, 0x40000);
        d.tAddressMode = addressMode(tsp, 0x8000, 0x20000);
        d.minFilter = d.magFilter = (key & 16) ? MTLSamplerMinMagFilterLinear : MTLSamplerMinMagFilterNearest;
        r->samplers[key] = [r->device newSamplerStateWithDescriptor:d];
        [d release];
    }
    return r->samplers[key];
}

// Bit 0 identifies shadow receivers, bit 1 holds current volume parity or
// open coverage, and bit 2 accumulates the shadow union across volumes.
enum Pass { Surface = 0, Volume = 1, Shadow = 2, Fold = 3 };
enum DepthKind {
    DepthSurface = 0, DepthVolume = 32, DepthVolumeOpen = 33,
    DepthFoldInclude = 34, DepthFoldExclude = 35, DepthClearParity = 36, DepthShadow = 37
};
static id<MTLDepthStencilState> depthState(Renderer *r, enum DepthKind kind, uint32_t isp, bool stencil) {
    unsigned mode = isp >> 29;
    bool write = !(isp & 0x04000000);
    unsigned key = kind == DepthSurface ? mode + 8 * write + 16 * stencil : (unsigned)kind;
    if (!r->depths[key]) {
        MTLDepthStencilDescriptor *d = [MTLDepthStencilDescriptor new];
        // Metal's eight comparison codes have the same order as ISP.
        bool vol = kind == DepthVolume || kind == DepthVolumeOpen;
        d.depthCompareFunction = kind == DepthSurface ? (MTLCompareFunction)mode :
            vol ? MTLCompareFunctionGreaterEqual : MTLCompareFunctionAlways;
        d.depthWriteEnabled = kind == DepthSurface && write;
        if (stencil) {
            MTLStencilDescriptor *s = [MTLStencilDescriptor new];
            if (kind == DepthSurface) {
                s.readMask = 7; s.writeMask = 7;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationReplace;
            } else if (kind == DepthVolume) {
                s.readMask = 7; s.writeMask = 2;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationInvert;
            } else if (kind == DepthVolumeOpen) {
                s.readMask = 7; s.writeMask = 2;
                s.stencilCompareFunction = MTLCompareFunctionAlways;
                s.depthStencilPassOperation = MTLStencilOperationReplace;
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
    unsigned key = (wire << 13) | (translucent ? (tsp >> 24) | 256 : 0) | (accum << 9) | (stencil << 10) | (pass << 11);
    id<MTLRenderPipelineState> state = r->pipelines[@(key)];
    if (state) return state;
    bool dst = translucent && (tsp & 0x01000000);
    bool src = translucent && (tsp & 0x02000000);
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [[r->library newFunctionWithName:(pass == Shadow || pass == Fold) ? @"fullscreen" : @"project"] autorelease];
    NSString *name = (pass == Shadow || pass == Fold) ? @"attenuate" : wire ? @"outline" : dst ? @"accumulate" : src ? @"resolve" : @"primary";
    d.fragmentFunction = [[r->library newFunctionWithName:name] autorelease];
    d.depthAttachmentPixelFormat = r->depth.pixelFormat;
    if (stencil) d.stencilAttachmentPixelFormat = r->depth.pixelFormat;
    d.colorAttachments[0].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (accum) d.colorAttachments[1].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (dst || pass == Volume || pass == Fold) d.colorAttachments[0].writeMask = MTLColorWriteMaskNone;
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
                    bool accum, bool stencil, bool crt, uint32_t slot) {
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
    MTLPixelFormat format = stencil ? MTLPixelFormatDepth32Float_Stencil8 : MTLPixelFormatDepth32Float;
    if (r->depth.width != w || r->depth.height != h || r->depth.pixelFormat != format) {
        [r->depth release];
        r->depth = texture(r, w, h, format, MTLStorageModePrivate, MTLTextureUsageRenderTarget);
    }
    if (accum && (r->accum.width != w || r->accum.height != h)) {
        [r->accum release];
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

static bool foldVolume(Renderer *r, id<MTLCommandBuffer> cmd, id<MTLRenderCommandEncoder> enc, bool accum, bool exclude) {
    (void)cmd;
    id<MTLRenderPipelineState> p = pipeline(r, Fold, false, 0, accum, true, false);
    id<MTLDepthStencilState> fold = depthState(r, exclude ? DepthFoldExclude : DepthFoldInclude, 0, true);
    id<MTLDepthStencilState> clear = depthState(r, DepthClearParity, 0, true);
    if (!p || !fold || !clear) return false;
    [enc setRenderPipelineState:p];
    [enc setCullMode:MTLCullModeNone];
    [enc setDepthStencilState:fold];
    [enc setStencilReferenceValue:exclude ? 3 : 7];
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

static bool encode(Renderer *r, id<MTLRenderCommandEncoder> enc, const Screen *s,
                   const Draw *draws, size_t n, bool accum, bool stencil) {
    [enc setVertexBuffer:r->vertices offset:0 atIndex:0];
    [enc setVertexBytes:s length:sizeof(*s) atIndex:1];
    [enc setFragmentBytes:s length:sizeof(*s) atIndex:0];
    // Guest Y points down. Positive signed area is clockwise in the viewport.
    [enc setFrontFacingWinding:MTLWindingClockwise];
    bool translucentLists = false;
    bool pendingVolume = false;
    for (size_t i = 0; i < n; i++) {
        const Draw *d = draws + i;
        if (stencil && !translucentLists && (d->list == 2 || d->list == 3)) {
            if (pendingVolume) {
                if (!foldVolume(r, nil, enc, accum, false)) return false;
                pendingVolume = false;
            }
            if (!shadowPass(r, enc, accum)) return false;
            translucentLists = true;
        }
        enum Pass pass = (d->list & 1) ? Volume : Surface;
        if (pass == Volume && !stencil) continue;
        unsigned volMode = d->isp >> 29;
        bool openVol = pass == Volume && !(d->pcw & 64) && volMode != 0;
        enum DepthKind dk = pass == Surface ? DepthSurface : (openVol ? DepthVolumeOpen : DepthVolume);
        id<MTLRenderPipelineState> p = pipeline(r, pass, d->list == 2, d->tsp, accum, stencil, s->wire);
        id<MTLDepthStencilState> depth = depthState(r, dk, d->isp, stencil);
        id<MTLSamplerState> smp = sampler(r, d->tsp);
        if (!p || !depth || !smp) return false;
        [enc setRenderPipelineState:p];
        [enc setDepthStencilState:depth];
        if (stencil) [enc setStencilReferenceValue:pass == Volume ? 2 : ((d->pcw >> 7) & 1)];
        unsigned cull = (d->isp >> 27) & 3;
        [enc setCullMode:cull == 2 ? MTLCullModeBack : cull == 3 ? MTLCullModeFront : MTLCullModeNone];
        [enc setFragmentBytes:d length:sizeof(*d) atIndex:1];
        [enc setFragmentTexture:d->texture < 0 ? r->white : r->textures[d->texture] atIndex:0];
        [enc setFragmentSamplerState:smp atIndex:0];
        [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:d->first vertexCount:d->count];
        if (pass == Volume) {
            if (volMode != 0) {
                if (!foldVolume(r, nil, enc, accum, volMode == 2)) return false;
                pendingVolume = false;
            } else {
                pendingVolume = true;
            }
        }
    }
    if (stencil && pendingVolume && !foldVolume(r, nil, enc, accum, false)) return false;
    return !stencil || shadowPass(r, enc, accum);
}

enum { VertexFloats = 13, TriangleFloats = 3 * VertexFloats };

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

// The CRT pass runs when crtW and crtH are set, and draws at that size.
uint32_t bc_metal_render(uint64_t handle, uint32_t w, uint32_t h, float logicalW, float logicalH,
                         float inset, uint32_t bg, uint32_t shadow, uint32_t wire, uint32_t crtW, uint32_t crtH, uint32_t slot,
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
        bool accum = wire, stencil = false;
        for (size_t i = 0; i < count; i++) {
            const Draw *d = draws + i;
            if (d->first % 3 || d->count % 3 || (size_t)d->first + d->count > floats / VertexFloats ||
                (d->texture >= 0 && (size_t)d->texture >= r->textures.count)) return 0;
            if (d->list == 2 && (d->tsp & 0x03000000)) accum = true;
            if ((d->list & 1) && (shadow & 256)) stencil = true;
        }
        if (!targets(r, w, h, outW, outH, accum, stencil, crt, slot)) return 0;
        Screen s = {logicalW, logicalH, inset, 1.f, logicalW / w, logicalH / h, shadow, wire,
                    fogRam, fogVert, clampMin, clampMax, fogDensity, {0}};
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
        id<MTLCommandBuffer> cmd = [r->queue commandBuffer];
        if (directLength) {
            [color replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:direct bytesPerRow:w*4];
        } else if (!drawScene(r, cmd, color, bg, &s, draws, count, accum, stencil)) return 0;
        if (crt && !phosphorPass(r, cmd, r->output[slot])) return 0;
        [cmd commit];
        [cmd waitUntilCompleted];
        if (cmd.status != MTLCommandBufferStatusCompleted) return 0;
        if (!slot) {
            [r->output[0] getBytes:out bytesPerRow:outW*4 fromRegion:MTLRegionMake2D(0,0,outW,outH) mipmapLevel:0];
            for (size_t i = 3; i < length; i += 4) out[i] = 255;
        }
        return 1;
    }
}
