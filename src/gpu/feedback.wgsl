struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) index: u32) -> VertexOut {
  let uv = array(vec2f(0, 0), vec2f(2, 0), vec2f(0, 2))[index];
  return VertexOut(vec4f(uv.x * 2 - 1, 1 - uv.y * 2, 0, 1), uv);
}

struct Parameters {
  motion: vec4f, // mix, threshold, gain, decay
  warp: vec4f,   // separation, bleed, inversion, time
  source: vec4f, // B is RGB, ring warp strength
  color: vec4f,  // zoom, hue, contrast, mirror
}

@group(0) @binding(0) var currentA: texture_2d<f32>;
@group(0) @binding(1) var snapshotA: texture_2d<f32>;
@group(0) @binding(2) var currentB: texture_2d<f32>;
@group(0) @binding(3) var snapshotB: texture_2d<f32>;
@group(0) @binding(4) var previous: texture_2d<f32>;
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var<uniform> params: Parameters;

fn hapRgb(sampled: vec4f) -> vec3f {
  let scale = sampled.b * (255.0 / 8.0) + 1;
  let co = (sampled.r - 128.0 / 255.0) / scale;
  let cg = (sampled.g - 128.0 / 255.0) / scale;
  return clamp(vec3f(sampled.a + co - cg, sampled.a + cg, sampled.a - co - cg), vec3f(0), vec3f(1));
}

fn sampleB(tex: texture_2d<f32>, uv: vec2f) -> vec3f {
  let pixel = textureSampleLevel(tex, linearSampler, uv, 0);
  return select(hapRgb(pixel), pixel.rgb, params.source.x > 0.5);
}

fn composite(uv: vec2f, shift: vec2f) -> vec3f {
  let a = hapRgb(textureSampleLevel(currentA, linearSampler, uv + shift, 0));
  let b = sampleB(currentB, vec2f(1 - uv.x, uv.y) + shift);
  return mix(a, b, params.motion.x);
}

fn colorDistance(a: vec3f, b: vec3f) -> f32 {
  let meanRed = (a.r + b.r) * 0.5;
  let delta = a - b;
  return sqrt(dot(vec3f((512 + meanRed) / 256, 4, (767 - meanRed) / 256), delta * delta)) / sqrt(8.99609375);
}

@fragment
fn feedback(in: VertexOut) -> @location(0) vec4f {
  // The original GLSL uses bottom-left UVs. WebGPU textures start at the top.
  let uv = in.uv;
  let mirrored = vec2f(1 - uv.x, uv.y);
  let time = params.warp.w;
  let center = vec2f(0.5);
  let delta = uv - center;
  let distanceToCenter = length(delta);
  let radius = fract(time / 3) * 0.5;
  let ring = center + delta * radius / max(distanceToCenter, 0.00001);
  let ringMix = max(0, 1 - abs(distanceToCenter - radius) / 0.15);

  let foreground = mix(sampleB(currentB, mirrored),
    hapRgb(textureSampleLevel(currentA, linearSampler, uv, 0)), params.motion.x);
  let snapshot = mix(sampleB(snapshotB, mirrored),
    hapRgb(textureSampleLevel(snapshotA, linearSampler, uv, 0)), params.motion.x);
  let difference = colorDistance(foreground, snapshot);
  let motion = select(0, difference * 5 * params.motion.z, difference >= params.motion.y);
  let trail = textureSampleLevel(previous, linearSampler, uv, 0).a * params.motion.w;
  let mask = select(select(0, trail, trail >= 0.3), 1, motion >= 0.3);

  let warped = mix(mix(uv, ring, ringMix * params.source.y), vec2f(foreground.r, 1 - foreground.g), mask * 2 * params.warp.y);
  let displacement = vec2f(sin(time), -cos(time)) * params.warp.x * 0.5 * (sin(time / 3) + 1) * 0.5;
  let red = composite(warped, vec2f(0)).r;
  let green = composite(warped, displacement).g;
  let blue = composite(warped, -displacement.yx).b;
  let rgb = vec3f(red, green, blue);
  return vec4f(mix(rgb, 1 - rgb, motion * 2 * params.warp.z), mask);
}

@fragment
fn present(in: VertexOut) -> @location(0) vec4f {
  let uv = (in.uv - 0.5) / params.color.x + 0.5;
  let sampleUv = vec2f(select(uv.x, 1 - uv.x, params.color.w > 0.5), uv.y);
  let rgb = textureSampleLevel(previous, linearSampler, sampleUv, 0).rgb;
  let axis = vec3f(0.57735027);
  let hue = rgb * cos(params.color.y) + cross(axis, rgb) * sin(params.color.y)
    + axis * dot(axis, rgb) * (1 - cos(params.color.y));
  return vec4f(clamp((hue - 0.5) * params.color.z + 0.5, vec3f(0), vec3f(1)), 1);
}
