// The light build leaves out subtitles and DRM, which we do not use. It ships without its own types.
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
