// Blood exports write checked slices. The host owns every output address,
// including these compatibility accessors for the player and renderer.
// Use bindOutput(instance.exports) once, before bc_init. A raw Wasm host
// supplies (ptr, capacity) to bc_copy_* and checks the returned byte count.
// bc_copy_scene writes header, vertices and calls consecutively. Both
// texture accessors share one scratch span, valid until the next lookup.
// No native pointer conversion or imported memory service is required.
export function bindOutput(wasm) {
  const buffers = new Map();
  let shader = 0;
  function buffer(id, key, size) {
    if (!size) return 0;
    const slots = buffers.get(id);
    if (!slots) return 0; // Released, like every export's refusal
    let slot = slots.get(key);
    if (!slot || slot.size < size) {
      if (slot) {
        slots.delete(key);
        wasm.blood_free(slot.ptr, slot.size);
      }
      const ptr = wasm.blood_alloc(size, 16) >>> 0;
      if (!ptr) throw new Error('Output buffer allocation failed');
      slot = {ptr, size};
      slots.set(key, slot);
    }
    return slot.ptr;
  }
  function copy(id, key, size, fn, ...args) {
    const ptr = buffer(id, key, size);
    if (ptr && fn(id, ...args, ptr, size) !== size) throw new Error('Invalid ' + key + ' output');
    return ptr;
  }
  const meta = id => buffers.get(id)?.get('scene')?.ptr || 0;
  return {
    ...wasm,
    bc_init(base) {
      const id = wasm.bc_init(base);
      if (id) buffers.set(id, new Map());
      return id;
    },
    bc_release(id) {
      if (!buffers.has(id)) return;
      for (const {ptr, size} of buffers.get(id).values()) wasm.blood_free(ptr, size);
      buffers.delete(id);
      wasm.bc_release(id);
      if (!buffers.size && shader) {
        wasm.blood_free(shader, wasm.bc_wgsl_len());
        shader = 0;
      }
    },
    bc_wgsl_ptr() {
      if (!shader) {
        const size = wasm.bc_wgsl_len();
        shader = wasm.blood_alloc(size, 16) >>> 0;
        if (!shader) throw new Error('Shader allocation failed');
        wasm.bc_wgsl(shader, size);
      }
      return shader;
    },
    bc_save_state(id) {
      const size = wasm.bc_save_state(id);
      copy(id, 'snapshot', size, wasm.bc_copy_state);
      return size;
    },
    bc_state_ptr: id => buffers.get(id)?.get('snapshot')?.ptr || 0,
    bc_vmu_bytes_ptr: id => copy(id, 'card', 131072, wasm.bc_copy_vmu),
    bc_vmu_lcd_ptr: id => copy(id, 'lcd', 1536, wasm.bc_copy_lcd),
    bc_extract_scene(id) {
      const result = wasm.bc_extract_scene(id);
      if (!result) {
        const size = wasm.bc_fb_len(id);
        if (wasm.bc_copy_direct(id, wasm.bc_fb_ptr(id), size) !== size) throw new Error('Invalid scanout');
      }
      const size = wasm.bc_scene_meta_len(id) + wasm.bc_scene_vertices_len(id) + wasm.bc_scene_calls_len(id);
      copy(id, 'scene', size, wasm.bc_copy_scene);
      return result;
    },
    bc_scene_meta_ptr: id => wasm.bc_scene_meta_len(id) ? meta(id) : 0,
    bc_scene_vertices_ptr: id => wasm.bc_scene_meta_len(id) ? meta(id) + wasm.bc_scene_meta_len(id) : 0,
    bc_scene_calls_ptr: id => wasm.bc_scene_meta_len(id) ? meta(id) + wasm.bc_scene_meta_len(id) + wasm.bc_scene_vertices_len(id) : 0,
    bc_scene_tex_ptr: (id, i) => copy(id, 'texture', wasm.bc_scene_tex_len(id, i), wasm.bc_copy_texture, i, 0),
    bc_scene_tex_mip_ptr: (id, i) => copy(id, 'texture', wasm.bc_scene_tex_mip_len(id, i), wasm.bc_copy_texture, i, 1),
  };
}
