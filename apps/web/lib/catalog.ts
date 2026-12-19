import { prisma } from "./db";

/** Shared catalog helpers for the import-from-* routes (YTM / Spotify). */

/** Slugify a name for unique-slug rows (artists, albums). */
export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "item";
}

/** Find an artist by insensitive name, or create one with a unique slug. */
export async function findOrCreateArtist(name: string) {
  const slugBase = slugify(name);
  let artist = await prisma.artist.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
  if (!artist) {
    let slug = slugBase;
    for (let i = 0; i < 50; i++) {
      const existing = await prisma.artist.findUnique({ where: { slug }, select: { id: true } });
      if (!existing) break;
      slug = `${slugBase}-${i}`;
    }
    artist = await prisma.artist.create({ data: { name, slug, searchBlob: name.toLowerCase() } });
  }
  return artist;
}

/** Find an album by artist+title (insensitive), or create one. */
export async function findOrCreateAlbum(artistId: string, title: string | undefined) {
  if (!title) return null;
  let album = await prisma.album.findFirst({ where: { artistId, title: { equals: title, mode: "insensitive" } } });
  if (!album) {
    const slugBase = slugify(title);
    let slug = slugBase;
    for (let i = 0; i < 50; i++) {
      const existing = await prisma.album.findUnique({ where: { slug }, select: { id: true } });
      if (!existing) break;
      slug = `${slugBase}-${i}`;
    }
    album = await prisma.album.create({ data: { title, slug, artistId, searchBlob: title.toLowerCase() } });
  }
  return album;
}