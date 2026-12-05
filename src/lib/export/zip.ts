import type JSZip from "jszip";

import type { ExportBundle } from "./bundle";

/**
 * Packs an export bundle with JSZip (SPEC §9). JSZip is loaded on the first
 * export only, so it stays out of the workspace's initial bundle.
 */

/** Fetches a library, e.g. "/vendor/tailwind.js", as bytes. */
export type LoadVendor = (url: string) => Promise<Uint8Array>;

export const ZIP_OPTIONS = { compression: "DEFLATE", compressionOptions: { level: 6 } } as const;

/** Everything goes into one folder named like the zip. Fails if a library cannot be loaded. */
export async function buildZip(bundle: ExportBundle, loadVendor: LoadVendor): Promise<JSZip> {
  const { default: JSZipClass } = await import("jszip");
  const zip = new JSZipClass();
  const folder = zip.folder(bundle.name);
  if (!folder) throw new Error("could not create the zip folder");

  const libraries = await Promise.all(
    Object.entries(bundle.vendor).map(async ([path, url]) => [path, await loadVendor(url)] as const),
  );
  for (const [path, content] of Object.entries(bundle.files)) folder.file(path, content);
  for (const [path, bytes] of libraries) folder.file(path, bytes);
  return zip;
}

/** Same-origin fetch of a library from `public/vendor/`. */
export const fetchVendor: LoadVendor = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};

/** Saves `blob` as a download named `fileName`. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start reading the URL only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
