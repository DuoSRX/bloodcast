// Guest triangles are shaded by bc_runtime. Present its RGBA texture using
// the runtime's own vertex layout and shader, with logical 640x480 corners.
export async function webgpu(canvas, gpu, code, onLost) {
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('WebGPU adapter unavailable');
  const device = await adapter.requestDevice();
  const format = gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({code});
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module, entryPoint: 'vs_main',
      buffers: [{arrayStride: 36, attributes: [
        {shaderLocation: 0, offset: 0, format: 'float32x3'},
        {shaderLocation: 1, offset: 12, format: 'float32x2'},
        {shaderLocation: 2, offset: 20, format: 'float32x4'},
      ]}],
    },
    fragment: {module, entryPoint: 'fs_main', targets: [{format}]},
    primitive: {topology: 'triangle-strip'},
  });
  function buffer(usage, values) {
    const data = new Float32Array(values);
    const result = device.createBuffer({size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(result, 0, data);
    return result;
  }
  const screen = buffer(GPUBufferUsage.UNIFORM, [640, 1, 0, 0]);
  const vertices = buffer(GPUBufferUsage.VERTEX, [
      0,   0, 1, 0, 0, 1, 1, 1, 1,
    640,   0, 1, 1, 0, 1, 1, 1, 1,
      0, 480, 1, 0, 1, 1, 1, 1, 1,
    640, 480, 1, 1, 1, 1, 1, 1, 1,
  ]);
  const sampler = device.createSampler();
  const context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  device.lost.then(onLost);
  let texture, bindGroup;
  return (pixels, width, height) => {
    if (!texture || texture.width !== width || texture.height !== height) {
      texture?.destroy();
      texture = device.createTexture({
        size: [width, height], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          {binding: 0, resource: {buffer: screen}},
          {binding: 1, resource: texture.createView()},
          {binding: 2, resource: sampler},
        ],
      });
    }
    device.queue.writeTexture({texture}, pixels, {bytesPerRow: width * 4}, [width, height]);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({colorAttachments: [{
      view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store',
      clearValue: [0, 0, 0, 1],
    }]});
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.setVertexBuffer(0, vertices);
    pass.draw(4);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
}

export function canvas2d(canvas) {
  const context = canvas.getContext('2d', {alpha: false});
  return (pixels, width, height) => context.putImageData(new ImageData(pixels, width, height), 0, 0);
}
