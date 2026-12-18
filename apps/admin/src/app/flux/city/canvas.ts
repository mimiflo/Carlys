import type * as THREE from 'three';
import { seeded } from './seeded';

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const x = canvas.getContext('2d');
  if (x === null) {
    throw new Error('Canvas 2D indisponible');
  }
  return x;
}

export function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, context2d(canvas)];
}

type CanvasTex = (
  w: number,
  h: number,
  draw: (x: CanvasRenderingContext2D, w: number, h: number) => void,
) => THREE.CanvasTexture;

/** Les petites textures dessinées à la volée : halo rond, faisceau, grain. */
export function sharedCanvases(canvasTex: CanvasTex) {
  const glowTex = canvasTex(64, 64, (x) => {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
  });
  const beamTex = canvasTex(8, 128, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0.9)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  });
  const [noise, nx] = newCanvas(64, 64);
  const image = nx.createImageData(64, 64);
  const grain = seeded(99);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.floor(grain() * 2147483647) % 256;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  nx.putImageData(image, 0, 0);

  return { glowTex, beamTex, noise };
}
