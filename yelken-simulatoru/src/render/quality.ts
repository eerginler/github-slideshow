export interface Quality {
  name: 'basic' | 'low' | 'medium' | 'high' | 'ultra';
  mobile: boolean;
  fft: number; oceanRings: number; oceanSegs: number;
  sky: number; skySteps: number;
  shadow: number; msaa: number; bloom: boolean;
  /** resolution of the mirror image relative to the screen; 0 = off */
  reflection: number;
  plants: number; pixelRatio: number; wake: number;
}
const Q = (o: Quality) => o;
export const LEVELS: Quality['name'][] = ['basic', 'low', 'medium', 'high', 'ultra'];
export const QUALITIES: Record<Quality['name'], Quality> = {
  basic: Q({ name: 'basic', mobile: false, fft: 128, oceanRings: 140, oceanSegs: 144, sky: 1024, skySteps: 22, shadow: 512, msaa: 0, bloom: false, reflection: 0, plants: 0.2, pixelRatio: 0.85, wake: 256 }),
  low: Q({ name: 'low', mobile: false, fft: 128, oceanRings: 190, oceanSegs: 200, sky: 2048, skySteps: 28, shadow: 1024, msaa: 2, bloom: false, reflection: 0, plants: 0.35, pixelRatio: 1, wake: 256 }),
  medium: Q({ name: 'medium', mobile: false, fft: 128, oceanRings: 250, oceanSegs: 288, sky: 3072, skySteps: 40, shadow: 2048, msaa: 4, bloom: true, reflection: 0.4, plants: 0.7, pixelRatio: 1.25, wake: 512 }),
  high: Q({ name: 'high', mobile: false, fft: 256, oceanRings: 300, oceanSegs: 384, sky: 4096, skySteps: 52, shadow: 2048, msaa: 4, bloom: true, reflection: 0.5, plants: 1, pixelRatio: 1.5, wake: 512 }),
  ultra: Q({ name: 'ultra', mobile: false, fft: 256, oceanRings: 380, oceanSegs: 512, sky: 8192, skySteps: 72, shadow: 4096, msaa: 8, bloom: true, reflection: 0.75, plants: 1.5, pixelRatio: 2, wake: 1024 }),
};

/** First guess from what the browser tells us. Built-in graphics start low: a black screen costs more than a plainer sea. */
export function guessQuality(gl: WebGL2RenderingContext): Quality['name'] {
  const ext = gl.getExtension('WEBGL_debug_renderer_info'), name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  const touch = matchMedia('(pointer: coarse)').matches;
  if (/swiftshader|llvmpipe|software|basic render/.test(name)) return 'basic';
  if (touch) return /apple/.test(name) ? 'medium' : 'low';
  if (/rtx|radeon rx [67]|apple m[1-9]|geforce gtx 1[06]|arc a/.test(name)) return 'high';
  if (/intel|uhd|iris|vega|mali|adreno|radeon\(tm\) graphics/.test(name)) return 'low';
  return 'medium';
}
