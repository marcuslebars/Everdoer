import { beforeEach, describe, expect, it } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";
import { deleteBlockImages, listBlockImages } from "@/server/services/dfy/site-images";
import type { AdminClient } from "@/server/services/done-for-you/purchases";
import { uploadPath } from "@/components/website/builder/uploads-context";

/** "Your uploads" (docs/site-builder.md → "Your uploads"): the builder's image library. */

const ORG = "11111111-1111-4111-8111-111111111111";
const CO = "22222222-2222-4222-8222-222222222222";
const scope = { organizationId: ORG, companyId: CO };
const STORAGE = "https://proj.supabase.co/storage/v1/object/public/site-images/";
const uuid = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;
const block = (n: number) => `${ORG}/${CO}/block-${uuid(n)}.jpg`;

let db: FakeDb;
let objects: Map<string, { created_at: string; size: number }>;
let removed: string[];
let listCalls: Array<{ dir: string; opts: unknown }>;

function admin(): AdminClient {
  const bucket = {
    list: async (dir: string, opts: unknown) => {
      listCalls.push({ dir, opts });
      const rows = [...objects.entries()]
        .filter(([p]) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/"))
        .sort((a, b) => (a[1].created_at < b[1].created_at ? 1 : -1))
        .map(([p, o]) => ({ name: p.slice(dir.length + 1), created_at: o.created_at, metadata: { size: o.size } }));
      return { data: rows, error: null };
    },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `${STORAGE}${path}` } }),
    remove: async (paths: string[]) => {
      removed.push(...paths);
      paths.forEach((p) => objects.delete(p));
      return { data: [], error: null };
    },
  };
  return Object.assign(db.client, { storage: { from: () => bucket } }) as unknown as AdminClient;
}

beforeEach(() => {
  removed = [];
  listCalls = [];
  objects = new Map([
    [block(1), { created_at: "2026-11-01T00:00:00Z", size: 120_000 }],
    [block(2), { created_at: "2026-11-20T00:00:00Z", size: 2_400_000 }],
    [block(3), { created_at: "2026-11-25T00:00:00Z", size: 80_000 }],
    [`${ORG}/${CO}/photo-${uuid(4)}.jpg`, { created_at: "2026-11-26T00:00:00Z", size: 1 }],
    [`${ORG}/${CO}/logo-${uuid(5)}.png`, { created_at: "2026-11-26T00:00:00Z", size: 1 }],
  ]);
  db = createFakeDb({
    company_sites: [
      {
        id: "site-1",
        organization_id: ORG,
        company_id: CO,
        // Block 1 is in a gallery; block 2 only in an older saved version; block 3 nowhere.
        content: { settings: { blocks: [{ id: "g", type: "gallery", images: [{ url: `${STORAGE}${block(1)}`, alt: "" }] }] }, versions: [{ savedAt: "x", draft: { posts: [{ cover: { url: `${STORAGE}${block(2)}` } }] } }] },
      },
    ],
  });
});

describe("the library", () => {
  it("lists only this company's block uploads, newest first, marking the ones the saved site still uses", async () => {
    const list = await listBlockImages(admin(), scope);
    expect(listCalls[0]).toEqual({ dir: `${ORG}/${CO}`, opts: { limit: 1000, sortBy: { column: "created_at", order: "desc" } } });
    expect(list.map((im) => [im.path, im.onSite, im.bytes])).toEqual([
      [block(3), false, 80_000],
      [block(2), true, 2_400_000],
      [block(1), true, 120_000],
    ]);
    expect(list[0].url).toBe(`${STORAGE}${block(3)}`);
    expect(uploadPath(list[0].url)).toBe(block(3));
  });

  it("deletes only uploads nothing saved uses, and only this company's", async () => {
    const other = `${ORG}/33333333-3333-4333-8333-333333333333/block-${uuid(6)}.jpg`;
    const res = await deleteBlockImages(admin(), scope, [block(1), block(2), block(3), block(3), other, `${ORG}/${CO}/photo-${uuid(4)}.jpg`, "../../x"]);
    expect(res).toEqual({ deleted: [block(3)], kept: [block(1), block(2)] });
    expect(removed).toEqual([block(3)]);
    expect(await deleteBlockImages(admin(), scope, [other])).toEqual({ deleted: [], kept: [] });
  });
});
