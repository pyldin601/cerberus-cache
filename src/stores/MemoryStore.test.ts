import { MemoryStore } from "./MemoryStore";

describe("MemoryStore", () => {
  test("miss on empty store returns { hit: false }", async () => {
    const store = new MemoryStore();
    const res = await store.get<string>("nope");
    expect(res.hit).toBe(false);
  });

  test("set() then get() returns { hit: true, value }", async () => {
    const store = new MemoryStore();
    await store.set("k", "v");
    const res = await store.get<string>("k");
    expect(res.hit).toBe(true);
    expect(res.value).toBe("v");
  });

  test("delete() removes the key (subsequent get is a miss)", async () => {
    const store = new MemoryStore();
    await store.set("k", "v");
    await store.delete("k");
    const res = await store.get<string>("k");
    expect(res.hit).toBe(false);
  });

  test("set() overwrites previous value", async () => {
    const store = new MemoryStore();
    await store.set("k", "v1");
    await store.set("k", "v2");
    const res = await store.get<string>("k");
    expect(res.hit).toBe(true);
    expect(res.value).toBe("v2");
  });

  test("independent keys do not collide", async () => {
    const store = new MemoryStore();
    await store.set("a", 1);
    await store.set("b", 2);

    const ra = await store.get<number>("a");
    const rb = await store.get<number>("b");

    expect(ra.hit && ra.value).toBe(1);
    expect(rb.hit && rb.value).toBe(2);
  });

  test("multiple instances are isolated", async () => {
    const s1 = new MemoryStore();
    const s2 = new MemoryStore();

    await s1.set("k", "v1");
    const r1 = await s1.get<string>("k");
    expect(r1.hit && r1.value).toBe("v1");

    const r2 = await s2.get<string>("k");
    expect(r2.hit).toBe(false); // not visible in s2
  });

  test("concurrent set/get operations behave consistently", async () => {
    const store = new MemoryStore();

    // Kick off interleaved ops
    const p1 = store.set("k", "v1");
    const p2 = store.set("k", "v2"); // overwrite may win depending on timing
    await Promise.all([p1, p2]);

    const r = await store.get<string>("k");
    expect(r.hit).toBe(true);
    // final write should be the last awaited one; we awaited both,
    // but order of resolution is not guaranteed—assert one of the expected values.
    expect(["v1", "v2"]).toContain(r.value);
  });
});
