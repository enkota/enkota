/**
 * Hero backdrop: pixel space drawn on a coarse grid and scaled up without smoothing.
 *   nebula   two drifting noise clouds (teal and orange), ordered-dithered into a few tones
 *   stars    square pixel stars flying slowly toward the viewer, twinkling as they pass
 *   planet   a banded, dithered planet rising at the bottom, with an orange glow on its rim
 * The cursor bends the stars and clouds away from it, like a lens.
 * Runs only while the hero is on screen, and draws one still frame for reduced motion.
 */
document.documentElement.classList.add('js');

// Copy fades in once it is a third on screen; the film plays only while visible.
const revealWatch = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
  if (!isIntersecting) return;
  target.classList.add('in');
  revealWatch.unobserve(target);
}), { threshold: 0.35 });
document.querySelectorAll('[data-reveal]').forEach(copy => revealWatch.observe(copy));

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
document.querySelectorAll('.game-film').forEach(film => {
  film.pause();
  new IntersectionObserver(([entry]) => {
    entry.isIntersecting && !reduced.matches ? film.play().catch(() => {}) : film.pause();
  }).observe(film);
});

// The boot splash plays as in the game: the dither trickles down the star, then two quick tears.
// Afterwards the tears come back now and then.
(() => {
  const logo = document.querySelector('.logo');
  if (!logo) return;
  const show = frame => logo.style.setProperty('--frame', frame);
  const play = (steps, done) => {
    const [[frame, seconds], ...rest] = steps;
    show(frame);
    setTimeout(() => (rest.length ? play(rest, done) : done?.()), seconds * 1000);
  };
  const intro = [[0, 0.6], ...Array.from({ length: 13 }, (_, i) => [i + 1, 0.05]), [14, 0.35], [15, 0.07], [14, 0.05], [16, 0.06], [14, 0]];
  const tear = () => setTimeout(() => {
    if (document.hidden || reduced.matches) return tear();
    play([[15, 0.07], [14, 0.05], [16, 0.06], [14, 0]], tear);
  }, 2500 + Math.random() * 2000);
  if (reduced.matches) show(14);
  else play(intro, tear);
})();

(() => {
  const canvas = document.querySelector('.space');
  if (!canvas) return;
  const hero = canvas.parentElement;
  const context = canvas.getContext('2d');

  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);
  const rgba = hex => {
    const n = parseInt(hex.slice(1), 16);
    return (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0;
  };
  const BG = rgba('#050608');
  const TEAL = ['#050608', '#0a1c24', '#103842', '#1d6470'].map(rgba);
  const EMBER = ['#050608', '#1e0c08', '#4a1a0a', '#8a3008'].map(rgba);
  const STAR = ['#050608', '#3a4352', '#9aa6b6', '#ffffff'].map(rgba);
  const PLANET = ['#050608', '#0a141c', '#112a36', '#1b4a58', '#2f7a84', '#8cc9c2'].map(rgba);
  const GLOW = ['#050608', '#3a1206', '#8a2c04', '#f45100', '#ffb27a'].map(rgba);

  // Seeded value noise, 0..1.
  const perm = new Uint8Array(512);
  {
    const order = [...Array(256).keys()];
    let seed = 7;
    for (let i = 255; i > 0; i--) {
      seed = (seed * 16807) % 2147483647;
      const j = seed % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let i = 0; i < 512; i++) perm[i] = order[i & 255];
  }
  const hash = (x, y) => perm[(perm[x & 255] + y) & 255] / 255;
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.15;
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const level = (value, threshold, steps) => Math.max(0, Math.min(steps, Math.floor(value * steps + threshold)));

  let cell, cols, rows, pixels, image, haze, hazeCols, stars;
  const pointer = { x: -1e4, y: -1e4, active: false };
  let energy = 0;

  function resize() {
    const box = hero.getBoundingClientRect();
    cell = box.width < 700 ? 3 : 4;
    cols = Math.ceil(box.width / cell);
    rows = Math.ceil(box.height / cell);
    canvas.width = cols;
    canvas.height = rows;
    canvas.style.width = `${cols * cell}px`;
    canvas.style.height = `${rows * cell}px`;
    image = context.createImageData(cols, rows);
    pixels = new Uint32Array(image.data.buffer);
    hazeCols = Math.ceil(cols / 2) + 1;
    haze = new Float32Array(hazeCols * (Math.ceil(rows / 2) + 1) * 2);
    const count = Math.round(cols * rows / 140);
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random(), phase: Math.random() * 7,
    }));
  }

  function draw(time) {
    const t = time / 1000;
    energy += ((pointer.active ? 1 : 0) - energy) * 0.06;
    const lens = 34 / cell * 4;
    const bend = (x, y) => {
      if (energy < 0.01) return [x, y, 0];
      const dx = x - pointer.x, dy = y - pointer.y;
      const pull = Math.exp(-(dx * dx + dy * dy) / (lens * lens * 4)) * energy;
      return [x + dx * pull * 0.7, y + dy * pull * 0.7, pull];
    };

    // Clouds are worked out on a half-size grid, then dithered per pixel.
    const hazeRows = haze.length / 2 / hazeCols;
    for (let hy = 0; hy < hazeRows; hy++) {
      for (let hx = 0; hx < hazeCols; hx++) {
        const [x, y, pull] = bend(hx * 2, hy * 2);
        const u = x / cols, v = y / rows;
        // Thinner behind the name in the middle, thicker toward the edges and the horizon.
        const edge = Math.min(1, Math.hypot((u - 0.5) * 1.3, (v - 0.42) * 1.6) * 1.5);
        const teal = smooth(0.42, 0.82, fbm(x * 0.018 + t * 0.012, y * 0.03 - t * 0.008)) * (0.35 + 0.65 * edge);
        const ember = smooth(0.5, 0.86, fbm(x * 0.014 - t * 0.01 + 31, y * 0.024 + t * 0.004 + 17)) * (0.2 + 0.8 * smooth(0.3, 1, v)) * 0.9;
        const index = (hy * hazeCols + hx) * 2;
        haze[index] = Math.min(1, teal + pull * 0.25);
        haze[index + 1] = ember;
      }
    }
    for (let y = 0; y < rows; y++) {
      const row = (y >> 1) * hazeCols;
      for (let x = 0; x < cols; x++) {
        const index = (row + (x >> 1)) * 2;
        const threshold = BAYER[(y & 3) * 4 + (x & 3)];
        const teal = level(haze[index] * 0.85, threshold, 3);
        const ember = level(haze[index + 1] * 0.75, threshold, 3);
        pixels[y * cols + x] = ember > teal ? EMBER[ember] : teal ? TEAL[teal] : BG;
      }
    }

    // Stars fly toward the viewer from the middle of the frame.
    const centreX = cols / 2, centreY = rows * 0.42, spread = Math.max(cols, rows) * 0.55;
    for (const star of stars) {
      if (!reduced.matches) star.z -= 0.0009;
      if (star.z <= 0.04) Object.assign(star, { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: 1 });
      const [sx, sy] = bend(centreX + star.x / star.z * spread * 0.35, centreY + star.y / star.z * spread * 0.35);
      const px = Math.round(sx), py = Math.round(sy);
      if (px < 0 || py < 0 || px >= cols - 1 || py >= rows - 1) continue;
      const near = 1 - star.z;
      const glint = 0.8 + 0.2 * Math.sin(t * 2.4 + star.phase * 9);
      const shade = level(Math.min(1, near * near * 1.6 + 0.12) * glint, BAYER[(py & 3) * 4 + (px & 3)], 3);
      if (!shade) continue;
      pixels[py * cols + px] = STAR[shade];
      if (near > 0.78) {
        pixels[py * cols + px + 1] = STAR[shade];
        pixels[(py + 1) * cols + px] = STAR[shade];
        pixels[(py + 1) * cols + px + 1] = STAR[shade];
      }
    }

    // Planet: rises into place on load, lit from the upper left, bands drifting round.
    const radius = Math.max(cols * 0.62, rows * 0.9);
    const rise = reduced.matches ? 1 : smooth(0, 3.2, t);
    const planetX = cols * 0.5, planetY = rows + radius * 0.78 + (1 - rise) * rows * 0.35;
    const light = [-0.45, -0.75, 0.48];
    const top = Math.max(0, Math.floor(planetY - radius * 1.08));
    for (let y = top; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const dx = (x - planetX) / radius, dy = (y - planetY) / radius;
        const distance = Math.hypot(dx, dy);
        const threshold = BAYER[(y & 3) * 4 + (x & 3)];
        if (distance > 1.07) continue;
        if (distance > 1) {
          // Thin atmosphere, brightest on the lit side.
          const lit = Math.max(0, -dy * 0.9 - dx * 0.4);
          const glow = (1 - (distance - 1) / 0.07) ** 2 * (0.25 + 0.75 * lit);
          const shade = level(glow * 0.95, threshold, 4);
          if (shade) pixels[y * cols + x] = GLOW[shade];
          continue;
        }
        const dz = Math.sqrt(1 - distance * distance);
        const lambert = Math.max(0, dx * light[0] + dy * light[1] + dz * light[2]);
        const longitude = Math.atan2(dx, dz);
        const bands = fbm(longitude * 2.2 + t * 0.03, dy * 14);
        const rim = smooth(0.93, 1, distance) * Math.max(0, -dy);
        let shade = level(lambert * (0.55 + 0.6 * bands) * 0.95 + 0.06, threshold, 5);
        pixels[y * cols + x] = PLANET[Math.max(1, shade)];
        const edge = level(rim * 0.9, threshold, 4);
        if (edge >= 2) pixels[y * cols + x] = GLOW[edge - 1];
      }
    }

    context.putImageData(image, 0, 0);
  }

  let running = false, last = 0, frame = 0;
  function tick(time) {
    if (!running) return;
    frame = requestAnimationFrame(tick);
    if (time - last < 1000 / 30) return;
    last = time;
    draw(time);
  }
  function start() {
    if (running || reduced.matches) return;
    running = true;
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(frame);
  }

  resize();
  draw(reduced.matches ? 6000 : 0);
  new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop())).observe(hero);
  new ResizeObserver(() => {
    resize();
    draw(performance.now());
  }).observe(hero);
  reduced.addEventListener('change', () => (reduced.matches ? (stop(), draw(6000)) : start()));

  hero.addEventListener('pointermove', event => {
    const box = hero.getBoundingClientRect();
    pointer.x = (event.clientX - box.left) / cell;
    pointer.y = (event.clientY - box.top) / cell;
    pointer.active = event.pointerType === 'mouse';
  });
  hero.addEventListener('pointerleave', () => (pointer.active = false));
})();
