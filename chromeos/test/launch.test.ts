import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { watchLaunches, type LaunchQueue } from "../src/launch.ts";

function fake() {
  let consumer: Parameters<LaunchQueue["setConsumer"]>[0] | undefined;
  const queue: LaunchQueue = {
    setConsumer(next) {
      consumer = next;
    },
  };
  const launch = (name: string) => consumer?.({ files: [{ name } as FileSystemFileHandle] });
  return { queue, launch };
}

const name = (handle: FileSystemFileHandle) => Promise.resolve(handle.name);

test("켤 때 온 파일이 첫 문서가 된다", async () => {
  const { queue, launch } = fake();
  const late: string[] = [];
  const first = watchLaunches(queue, name, (file) => late.push(file), () => assert.fail("실패가 없어야 한다"), 20);
  launch("a.md");
  assert.equal(await first, "a.md");
  assert.deepEqual(late, []);
});

test("온 파일이 없으면 빈 문서로 간다", async () => {
  const { queue } = fake();
  assert.equal(await watchLaunches(queue, name, () => assert.fail(), () => assert.fail(), 5), null);
  assert.equal(await watchLaunches(undefined, name, () => assert.fail(), () => assert.fail(), 5), null);
});

test("창이 뜬 뒤에 온 파일도 버리지 않는다", async () => {
  const { queue, launch } = fake();
  const late: string[] = [];
  await watchLaunches(queue, name, (file) => late.push(file), () => assert.fail(), 5);
  launch("b.md");
  await sleep(5);
  launch("c.md");
  await sleep(5);
  assert.deepEqual(late, ["b.md", "c.md"]);
});

test("첫 파일을 읽는 데 오래 걸려도 빈 문서로 넘어가지 않는다", async () => {
  const { queue, launch } = fake();
  const slow = async (handle: FileSystemFileHandle) => {
    await sleep(30);
    return handle.name;
  };
  const first = watchLaunches(queue, slow, () => assert.fail("늦은 파일이 아니다"), () => assert.fail(), 5);
  launch("big.md");
  assert.equal(await first, "big.md");
});

test("읽지 못하면 까닭을 넘기고 빈 문서로 간다", async () => {
  const { queue, launch } = fake();
  const errors: unknown[] = [];
  const broken = () => Promise.reject(new Error("권한 없음"));
  const first = watchLaunches(queue, broken, () => assert.fail(), (error) => errors.push(error), 20);
  launch("d.md");
  assert.equal(await first, null);
  assert.equal(errors.length, 1);
});
