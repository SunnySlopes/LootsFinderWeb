/** Resolve a site file against the current page directory, including subdirectory hosts. */
export function assetUrl(relativePath: string): string {
  return new URL(relativePath.replace(/^\/+/, ''), document.baseURI).href;
}

// Draw the map icons from embedded data URLs. Besides removing 49 tiny network
// requests, a data URL keeps the map canvas origin-clean when index.html is
// opened directly through file:// (file-backed images would taint it in Chrome).
const iconModules = import.meta.glob('../../icons/*.png', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>;
const ICON_DATA_URLS: Record<string, string> = {};
for (const [file, url] of Object.entries(iconModules)) {
  const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.png$/, '');
  ICON_DATA_URLS[name] = url;
}

export function iconUrl(name: string): string {
  return ICON_DATA_URLS[name] || assetUrl(`icons/${name}.png`);
}
