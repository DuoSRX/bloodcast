// Synchronous PVR2 presentation on Apple GPUs. No pointer into Blood memory
// outlives its call. One in-flight frame lets us reuse targets and vertices.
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
} Screen;

// Embed MSL so the installed binary works independently of its working directory.
#define MSL(...) @#__VA_ARGS__
static NSString *const shader = @"#include <metal_stdlib>\n" MSL(
    using namespace metal;
    struct Screen {
        float width, height, inset, maxInvW;
        float pixelW, pixelH;
        uint shadow, wire;
    };
    struct Draw {
        uint first, count, list, isp, tsp, pcw;
        int texture;
        uint cutoff, x0, y0, x1, y1;
    };
    struct Vertex {
        float x,y,invW,u,v,r,g,b,a,ro,go,bo;
    };
    struct Interpolants {
        float4 pos [[position]];
        float2 uv;
        float4 color;
        float3 offset;
    };
    vertex Interpolants project(uint i [[vertex_id]], device const Vertex *vertices [[buffer(0)]],
                                constant Screen &s [[buffer(1)]]) {
        Vertex v = vertices[i];
        float2 ndc = float2((v.x + s.inset) * (2.f / s.width) - 1.f, 1.f - v.y * (2.f / s.height));
        float z = clamp(v.invW, 1.e-20f, s.maxInvW);
        float w = 1.f / z;
        // The perspective divide leaves linear screen-space reciprocal W for
        // depth, while the rasterizer perspective-corrects UV and both colors.
        return {float4(ndc * w, min((z / s.maxInvW) * w, w), w),
                float2(v.u,v.v), float4(v.r,v.g,v.b,v.a), float3(v.ro,v.go,v.bo)};
    }

    inline float4 shade(Interpolants v, constant Screen &s, constant Draw &d,
                        texture2d<float> tex, sampler smp, bool front) {
        uint mode = (d.pcw >> 16) & 3;
        if (mode >= 2) {
            float2 p = v.pos.xy * float2(s.pixelW, s.pixelH) - float2(s.inset, 0);
            bool inside = p.x >= d.x0 && p.y >= d.y0 && p.x < d.x1 && p.y < d.y1;
            if (inside != (mode == 2)) discard_fragment();
        }
        if (d.list & 1) return float4(0);
        float4 c = v.color;
        if (!(d.tsp & 0x100000)) c.a = 1;
        if (d.texture >= 0) {
            float4 t = tex.sample(smp, clamp(v.uv, -65536.f, 65536.f));
            if (d.tsp & 0x80000) t.a = 1;
            switch ((d.tsp >> 6) & 3) {
                case 0: c = t; break;
                case 2: c.rgb = mix(c.rgb, t.rgb, t.a); break;
                default: c *= t; break;
            }
        }
        c.rgb += v.offset;
        if (d.list == 4 && c.a < float(d.cutoff) / 255.f) discard_fragment();
        if (s.wire) return front ? float4(220,20,60,255)/255.f : float4(0,1,1,1);
        return c;
    }
    fragment float4 primary(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                            constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                            sampler smp [[sampler(0)]], bool front [[front_facing]]) {
        return shade(v, s, d, tex, smp, front);
    }
    // Framebuffer fetch reads the previous accumulation value at this pixel
    // in raster order, including overlaps within a single draw call.
    struct Secondary { float4 rgba [[color(1)]]; };
    fragment Secondary accumulate(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                                 constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                                 sampler smp [[sampler(0)]], bool front [[front_facing]],
                                 float4 previous [[color(1)]]) {
        float4 c = shade(v, s, d, tex, smp, front);
        return {(d.tsp & 0x02000000) ? previous : c};
    }
    fragment float4 resolve(Interpolants v [[stage_in]], constant Screen &s [[buffer(0)]],
                            constant Draw &d [[buffer(1)]], texture2d<float> tex [[texture(0)]],
                            sampler smp [[sampler(0)]], bool front [[front_facing]],
                            float4 previous [[color(1)]]) {
        shade(v, s, d, tex, smp, front);
        return previous;
    }
    vertex float4 fullscreen(uint i [[vertex_id]]) {
        return float4(i == 1 ? 3 : -1, i == 2 ? 3 : -1, 0, 1);
    }
    fragment float4 attenuate(float4 c [[color(0)]], constant Screen &s [[buffer(0)]]) {
        c.rgb = floor(round(c.rgb * 255.f) * float(s.shadow & 255) / 256.f) / 255.f;
        return c;
    }
);
#undef MSL

typedef struct {
    id<MTLDevice> device;
    id<MTLCommandQueue> queue;
    id<MTLLibrary> library;
    id<MTLBuffer> vertices, scanout;
    size_t stride;
    id<MTLTexture> color, depth, accum, white;
    NSMutableDictionary *pipelines, *previous, *current;
    NSMutableArray *textures;
    id<MTLSamplerState> samplers[32];
    id<MTLDepthStencilState> depths[34];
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
        for (int i = 0; i < 34; i++) [r->depths[i] release];
        [r->pipelines release];
        [r->previous release];
        [r->current release];
        [r->textures release];
        [r->white release];
        [r->color release];
        [r->accum release];
        [r->depth release];
        [r->vertices release];
        [r->scanout release];
        [r->library release];
        [r->queue release];
        [r->device release];
        free(r);
    }
}

uint64_t bc_metal_open(void) {
    @autoreleasepool {
        Renderer *r = calloc(1, sizeof(*r));
        if (!r) return 0;
        r->device = MTLCreateSystemDefaultDevice();
        if (![r->device supportsFamily:MTLGPUFamilyApple1]) {
            bc_metal_close((uintptr_t)r);
            return 0;
        }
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

// The low stencil bit identifies receivers. Each passing volume crossing
// toggles bit 1. A fullscreen pass darkens value 3 and clears both bits.
enum Pass { Surface, Volume, Shadow };
static id<MTLDepthStencilState> depthState(Renderer *r, enum Pass pass, uint32_t isp, bool stencil) {
    unsigned mode = isp >> 29;
    bool write = !(isp & 0x04000000);
    unsigned key = pass == Shadow ? 33 : pass == Volume ? 32 : mode + 8 * write + 16 * stencil;
    if (!r->depths[key]) {
        MTLDepthStencilDescriptor *d = [MTLDepthStencilDescriptor new];
        // Metal's eight comparison codes have the same order as ISP.
        d.depthCompareFunction = pass == Surface ? (MTLCompareFunction)mode :
            pass == Volume ? MTLCompareFunctionGreaterEqual : MTLCompareFunctionAlways;
        d.depthWriteEnabled = pass == Surface && write;
        if (stencil) {
            MTLStencilDescriptor *s = [MTLStencilDescriptor new];
            s.readMask = 3;
            s.writeMask = pass == Volume ? 2 : 3;
            s.stencilCompareFunction = pass == Shadow ? MTLCompareFunctionEqual : MTLCompareFunctionAlways;
            s.depthStencilPassOperation = pass == Volume ? MTLStencilOperationInvert :
                pass == Shadow ? MTLStencilOperationZero : MTLStencilOperationReplace;
            if (pass == Shadow) s.stencilFailureOperation = MTLStencilOperationZero;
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
                                           uint32_t tsp, bool accum, bool stencil) {
    unsigned key = (translucent ? (tsp >> 24) | 256 : 0) | (accum << 9) | (stencil << 10) | (pass << 11);
    id<MTLRenderPipelineState> state = r->pipelines[@(key)];
    if (state) return state;
    bool dst = translucent && (tsp & 0x01000000);
    bool src = translucent && (tsp & 0x02000000);
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [[r->library newFunctionWithName:pass == Shadow ? @"fullscreen" : @"project"] autorelease];
    NSString *name = pass == Shadow ? @"attenuate" : dst ? @"accumulate" : src ? @"resolve" : @"primary";
    d.fragmentFunction = [[r->library newFunctionWithName:name] autorelease];
    d.depthAttachmentPixelFormat = r->depth.pixelFormat;
    if (stencil) d.stencilAttachmentPixelFormat = r->depth.pixelFormat;
    d.colorAttachments[0].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (accum) d.colorAttachments[1].pixelFormat = MTLPixelFormatRGBA8Unorm;
    if (dst || pass == Volume) d.colorAttachments[0].writeMask = MTLColorWriteMaskNone;
    if (accum && !dst) d.colorAttachments[1].writeMask = MTLColorWriteMaskNone;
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

static bool targets(Renderer *r, uint32_t w, uint32_t h, bool accum, bool stencil) {
    if (r->color.width != w || r->color.height != h) {
        [r->color release];
        [r->depth release]; r->depth = nil;
        [r->accum release]; r->accum = nil;
        // A buffer-backed target is already in row order. Avoid getBytes'
        // tiled-to-linear conversion on every presentation.
        [r->scanout release];
        NSUInteger align = [r->device minimumLinearTextureAlignmentForPixelFormat:MTLPixelFormatRGBA8Unorm];
        r->stride = (w * 4 + align - 1) & ~(align - 1);
        r->scanout = [r->device newBufferWithLength:r->stride * h options:MTLResourceStorageModeShared];
        MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
            width:w height:h mipmapped:NO];
        d.storageMode = MTLStorageModeShared;
        d.usage = MTLTextureUsageRenderTarget;
        r->color = [r->scanout newTextureWithDescriptor:d offset:0 bytesPerRow:r->stride];
    }
    MTLPixelFormat format = stencil ? MTLPixelFormatDepth32Float_Stencil8 : MTLPixelFormatDepth32Float;
    if (r->depth.pixelFormat != format) {
        [r->depth release];
        r->depth = texture(r, w, h, format, MTLStorageModePrivate, MTLTextureUsageRenderTarget);
    }
    if (accum && !r->accum)
        r->accum = texture(r, w, h, MTLPixelFormatRGBA8Unorm, MTLStorageModePrivate, MTLTextureUsageRenderTarget);
    return r->color && r->depth && (!accum || r->accum);
}

static bool shadowPass(Renderer *r, id<MTLRenderCommandEncoder> enc, bool accum) {
    id<MTLRenderPipelineState> p = pipeline(r, Shadow, false, 0, accum, true);
    id<MTLDepthStencilState> depth = depthState(r, Shadow, 0, true);
    if (!p || !depth) return false;
    [enc setRenderPipelineState:p];
    [enc setDepthStencilState:depth];
    [enc setStencilReferenceValue:3];
    [enc setCullMode:MTLCullModeNone];
    [enc setTriangleFillMode:MTLTriangleFillModeFill];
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
    for (size_t i = 0; i < n; i++) {
        const Draw *d = draws + i;
        if (stencil && !translucentLists && (d->list == 2 || d->list == 3)) {
            if (!shadowPass(r, enc, accum)) return false;
            translucentLists = true;
        }
        enum Pass pass = (d->list & 1) ? Volume : Surface;
        if (pass == Volume && !stencil) continue;
        id<MTLRenderPipelineState> p = pipeline(r, pass, d->list == 2, d->tsp, accum, stencil);
        id<MTLDepthStencilState> depth = depthState(r, pass, d->isp, stencil);
        id<MTLSamplerState> smp = sampler(r, d->tsp);
        if (!p || !depth || !smp) return false;
        [enc setRenderPipelineState:p];
        [enc setDepthStencilState:depth];
        if (stencil) [enc setStencilReferenceValue:(d->pcw >> 7) & 1];
        unsigned cull = (d->isp >> 27) & 3;
        [enc setCullMode:cull == 2 ? MTLCullModeBack : cull == 3 ? MTLCullModeFront : MTLCullModeNone];
        [enc setTriangleFillMode:s->wire && pass == Surface ? MTLTriangleFillModeLines : MTLTriangleFillModeFill];
        [enc setFragmentBytes:d length:sizeof(*d) atIndex:1];
        [enc setFragmentTexture:d->texture < 0 ? r->white : r->textures[d->texture] atIndex:0];
        [enc setFragmentSamplerState:smp atIndex:0];
        [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:d->first vertexCount:d->count];
    }
    return !stencil || shadowPass(r, enc, accum);
}

uint32_t bc_metal_render(uint64_t handle, uint32_t w, uint32_t h, float logicalW, float logicalH,
                         float inset, uint32_t bg, uint32_t shadow, uint32_t wire,
                         const float *vertices, size_t floats, const Draw *draws, size_t count,
                         uint8_t *out, size_t length) {
    @autoreleasepool {
        Renderer *r = (Renderer *)(uintptr_t)handle;
        if (!w || !h || w > 3416 || h > 1920 || length != w * h * 4 || floats % 12 ||
            floats > 262144 * 36 || count > 262144) return 0;
        bool accum = false, stencil = false;
        for (size_t i = 0; i < count; i++) {
            const Draw *d = draws + i;
            if ((size_t)d->first + d->count > floats / 12 ||
                (d->texture >= 0 && (size_t)d->texture >= r->textures.count)) return 0;
            if (d->list == 2 && (d->tsp & 0x03000000)) accum = true;
            if ((d->list & 1) && (shadow & 256)) stencil = true;
        }
        if (!targets(r, w, h, accum, stencil)) return 0;
        Screen s = {logicalW, logicalH, inset, 1.f, logicalW / w, logicalH / h, shadow, wire};
        for (size_t i = 2; i < floats; i += 12) {
            if (!isfinite(vertices[i]) || vertices[i] <= 0) return 0;
            s.maxInvW = fmaxf(vertices[i], s.maxInvW);
        }
        size_t bytes = floats * sizeof(float);
        if (bytes > r->vertices.length) {
            [r->vertices release];
            r->vertices = [r->device newBufferWithLength:(bytes + 65535) & ~(size_t)65535
                options:MTLResourceStorageModeShared];
            if (!r->vertices) return 0;
        }
        if (bytes) memcpy(r->vertices.contents, vertices, bytes);
        MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture = r->color;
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
        id<MTLCommandBuffer> cmd = [r->queue commandBuffer];
        id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
        if (!enc) return 0;
        bool ok = encode(r, enc, &s, draws, count, accum, stencil);
        [enc endEncoding];
        if (!ok) return 0;
        [cmd commit];
        [cmd waitUntilCompleted];
        if (cmd.status != MTLCommandBufferStatusCompleted) return 0;
        // Alpha participates in blending, but scanout is opaque.
        const uint8_t *row = r->scanout.contents;
        for (uint32_t y = 0; y < h; y++, row += r->stride, out += w * 4) {
            for (uint32_t x = 0; x < w; x++) {
                uint32_t rgba;
                memcpy(&rgba, row + x * 4, 4);
                rgba |= 0xff000000;
                memcpy(out + x * 4, &rgba, 4);
            }
        }
        return 1;
    }
}
