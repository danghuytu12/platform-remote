/** Cờ bay trên nền sân chuyển động. Chỉ có ở giao diện Manchester United. Mỗi chỗ có class "scene" được vẽ đè lên ảnh nền đứng yên của chính nó, cùng cách cắt ảnh.
    Không vẽ được, hoặc máy bật Giảm chuyển động, thì còn nguyên ảnh đứng yên.
    Đổi stadium.webp thì phải làm lại stadium-back.webp (sân không có cờ), stadium-mask.webp (vùng cờ, vùng trời) và các tọa độ dưới đây. */
const SIZE = [1536, 1024]; // cỡ ảnh, mọi số trong phần vẽ đều tính theo điểm ảnh này
const MAX_DPR = 2;

const VERTEX = 'attribute vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }';
const FRAGMENT = `
precision highp float;
uniform sampler2D photo, back, mask; // ảnh gốc, sân không có cờ, vùng (nửa trên: cờ, nửa dưới: trời)
uniform vec4 crop; // góc trái trên của phần ảnh đang thấy, và số điểm ảnh ứng với một điểm vẽ
uniform float height, t;

const vec2 SIZE = vec2(1536., 1024.);

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float smoke(vec2 p) {
  float sum = 0., k = .5;
  for (int i = 0; i < 4; i++) { sum += k * noise(p); p = p * 2.03 + 17.; k *= .5; }
  return sum;
}
float flagAt(vec2 p) { return texture2D(mask, vec2(p.x / SIZE.x, clamp(p.y / SIZE.y, 0., .998) * .5)).r; }
float skyAt(vec2 p) { return texture2D(mask, vec2(p.x / SIZE.x, .5 + clamp(p.y / SIZE.y, .002, 1.) * .5)).r; }

/** Cách cán cờ bao xa: 0 ở cán, 1 ở đầu cờ. */
float reach(vec2 p) { return clamp((1512. - p.y * .036 - p.x) / 790., 0., 1.); }

/** Sóng chạy từ cán ra đầu cờ, càng xa cán càng mạnh. z là độ nghiêng của mặt vải, để tính sáng tối. */
vec3 wave(vec2 p) {
  float s = reach(p), power = s * (.45 + .55 * s);
  float a = s * 9.5 - t * 3.6 + p.y * .0035;
  float b = s * 17. - t * 5.3 - p.y * .008 + 1.7;
  float gust = .8 + .2 * sin(t * .7);
  return vec3(
    power * gust * (17. * sin(a + 1.1) + 5. * sin(b)),
    power * gust * (30. * sin(a) + 8. * sin(b + .6)) + s * s * 9. * sin(t * .9),
    gust * smoothstep(0., .3, s) * (.68 * cos(a + .5) + .32 * cos(b + .9)));
}

vec3 stadium(vec2 p) {
  float sky = skyAt(p);
  // Khói trong ảnh cuộn chậm, thêm một lớp khói mới trôi lên
  vec2 drift = vec2(smoke(p * .006 + vec2(t * .10, t * .16)), smoke(p * .006 + vec2(5.2, t * .19))) - .47;
  float haze = sky + smoothstep(540., 610., p.y) * (1. - smoothstep(700., 760., p.y)) * smoothstep(420., 260., p.x);
  vec2 push = drift * 95. * min(haze, 1.);
  push *= mix(1., skyAt(p + push), step(p.y, 500.)); // không kéo khung mái lên trời
  vec3 c = texture2D(back, (p + push) / SIZE).rgb;
  float puff = smoke(p * vec2(.0042, .0052) + vec2(-t * .10, t * .20) + drift * 1.4);
  puff = smoothstep(.42, .85, puff) * (1. - smoothstep(850., 1300., p.x)) * smoothstep(-150., 330., p.y);
  c += vec3(.62, .035, .03) * puff * (sky * .85 + .10);

  // Đèn sân nhấp nháy, mỗi cụm một nhịp
  float light = smoothstep(.62, 1., min(c.g, c.b)) * step(270., p.y) * step(p.y, 620.);
  float beat = noise(vec2(p.x * .022, t * 3.2));
  c *= 1. - light * (1. - beat) * .22;
  float row = p.y - (560. - .145 * p.x);
  float glow = exp(-row * row / 5200.) * smoothstep(150., 260., p.x) * smoothstep(1060., 930., p.x);
  c += vec3(.55, .60, .72) * glow * .42 * smoothstep(.3, .85, noise(vec2(p.x * .007 - t * .55, t * .5)));

  // Pháo sáng trên khán đài bập bùng
  float flare = exp(-dot(p - vec2(268., 636.), p - vec2(268., 636.)) / 5200.) + exp(-dot(p - vec2(22., 694.), p - vec2(22., 694.)) / 6500.)
    + exp(-dot(p - vec2(672., 780.), p - vec2(672., 780.)) / 2600.);
  c += vec3(.75, .10, .05) * flare * (noise(vec2(t * 6., p.x * .01)) - .25);

  // Khán đài: người nhấp nhô, máy ảnh lóe sáng
  float crowd = smoothstep(545., 580., p.y) * (1. - smoothstep(815., 835., p.y)) * (1. - smoothstep(1000., 1100., p.x));
  c *= 1. + crowd * .75 * (noise(p * .075 + vec2(t * .9, sin(t * 1.7) * .8)) - .5);
  vec2 seat = floor(p / 15.), in_seat = fract(p / 15.) - .5;
  float turn = floor(t * 2.4 + hash(seat) * 9.);
  float flash = step(.9935, hash(seat + turn * 1.37)) * (1. - fract(t * 2.4 + hash(seat) * 9.));
  c += vec3(1., .95, .9) * crowd * flash * smoothstep(.42, .0, length(in_seat));
  return c;
}

/** Tàn lửa bay lên, lượn theo gió. */
vec3 sparks(vec2 p) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < 3; i++) {
    float k = float(i), cell = 118. + 46. * k;
    vec2 q = p + vec2(sin(t * .8 + p.y * .008 + k * 2.) * 20. - t * (15. + 8. * k), t * (62. + 24. * k)) + k * 71.;
    vec2 id = floor(q / cell);
    vec2 at = (fract(q / cell) - .2 - .6 * vec2(hash(id + k), hash(id + k + 9.1))) * cell;
    at = vec2(at.x + at.y * .35, at.y * .55);
    float on = step(.52, hash(id + k * 3.3 + 2.)) * (.55 + .45 * sin(t * 7. + hash(id) * 40.));
    sum += vec3(1., .42, .12) * on * (smoothstep(2.9, .6, length(at)) + .20 * exp(-dot(at, at) / 60.));
  }
  return sum * smoothstep(900., 620., p.y) * smoothstep(1300., 900., p.x);
}

void main() {
  vec2 p = crop.xy + vec2(gl_FragCoord.x, height - gl_FragCoord.y) * crop.zw;
  // Máy quay lia rất nhẹ ở phía sau, cán cờ đứng yên. Phóng nhẹ để không lộ mép ảnh.
  float still = smoothstep(1060., 1400., p.x);
  vec2 far = mix((p - SIZE * .5) * .975 + SIZE * .5 + vec2(9. * sin(t * .31), 5. * sin(t * .23)), p, still);
  vec3 c = stadium(far) + sparks(p);

  // Tìm điểm trên lá cờ đang nằm ở chỗ này
  vec2 q = p - wave(p).xy;
  q = p - wave(q).xy;
  vec3 w = wave(q);
  float cloth = flagAt(q);
  vec3 f = texture2D(photo, q / SIZE).rgb;
  f *= 1. + .42 * w.z;
  f += vec3(.16, .03, .02) * pow(max(w.z, 0.), 3.);
  gl_FragColor = vec4(mix(c, f, cloth), 1.);
}`;

const load = async (src) => { const img = new Image(); img.src = src; await img.decode(); return img; };
let images; // chỉ tải khi có chỗ cần vẽ, hai chỗ dùng chung
const allImages = () => (images ??= Promise.all(['/stadium.webp', '/stadium-back.webp', '/stadium-mask.webp'].map(load)).catch((e) => { images = null; throw e; }));

function painter(gl, pictures) {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Không dựng được phần vẽ cờ');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(gl.getAttribLocation(program, 'at'));
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'at'), 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  pictures.forEach((picture, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.uniform1i(at(['photo', 'back', 'mask'][i]), i);
  });
  const crop = at('crop'), height = at('height'), time = at('t');
  return (w, h, x, y, seconds) => {
    const scale = Math.max(w / SIZE[0], h / SIZE[1]); // như background-size: cover
    gl.viewport(0, 0, w, h);
    gl.uniform4f(crop, (SIZE[0] - w / scale) * x, (SIZE[1] - h / scale) * y, 1 / scale, 1 / scale);
    gl.uniform1f(height, h);
    gl.uniform1f(time, seconds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function fly(host) {
  let canvas = null, draw = null, seen = false, starting = false, broken = false, timer = 0, clock = 0, last = 0;
  const wanted = () => !calm.matches && document.documentElement.dataset.theme === 'mu';
  const moving = () => seen && !document.hidden && wanted();

  function frame(now) {
    timer = 0;
    if (!wanted()) drop();
    if (!moving() || !draw) return;
    clock += Math.min(now - last, 100) / 1000; // vừa quay lại thì bay tiếp từ chỗ cũ
    last = now;
    const dpr = Math.min(devicePixelRatio, MAX_DPR), w = Math.round(host.clientWidth * dpr), h = Math.round(host.clientHeight * dpr);
    if (w && h) {
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; place(); }
      draw(w, h, x, y, clock);
    }
    timer = requestAnimationFrame(frame);
  }

  let x = 0.5, y = 0.5;
  function place() { // cắt ảnh đúng như ảnh đứng yên trong style.css
    [x, y] = getComputedStyle(host, '::before').backgroundPosition.split(' ').map((v) => parseFloat(v) / 100);
  }

  function drop() {
    canvas?.remove();
    canvas = draw = null;
  }

  async function update() {
    if (!wanted()) drop();
    if (!moving() || starting || broken) return;
    if (!draw) {
      starting = true;
      try {
        const pictures = await allImages();
        canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
        if (!gl) throw new Error('Máy không có WebGL');
        draw = painter(gl, pictures);
        canvas.addEventListener('webglcontextlost', () => { drop(); setTimeout(update, 1000); });
        host.append(canvas);
        if (!wanted()) drop(); // vừa đổi giao diện trong lúc tải ảnh
      } catch (e) {
        console.warn('Ảnh nền đứng yên:', e.message);
        drop();
        broken = true; // còn ảnh đứng yên, lần mở trang sau thử lại
      }
      starting = false;
    }
    if (draw && moving() && !timer) { last = performance.now(); timer = requestAnimationFrame(frame); }
  }

  new IntersectionObserver((entries) => { seen = entries.at(-1).isIntersecting; update(); }).observe(host);
  document.addEventListener('visibilitychange', update);
  calm.addEventListener('change', update);
  document.addEventListener('theme', update);
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
document.querySelectorAll('.scene').forEach(fly);
