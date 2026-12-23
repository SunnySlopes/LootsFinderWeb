/** Resolve a site file against the current page directory, including subdirectory hosts. */
export function assetUrl(relativePath: string): string {
  return new URL(relativePath.replace(/^\/+/, ''), document.baseURI).href;
}

export function iconUrl(name: string): string {
  return assetUrl(`icons/${name}.png`);
}
