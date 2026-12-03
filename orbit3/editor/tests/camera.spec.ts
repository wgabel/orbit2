import { expect, test } from "@playwright/test";
import { Camera, CameraGesture } from "../src/camera";

test("pinch preserves midpoint world position and remaining contact pans", () => {
  const camera = new Camera();
  const gesture = new CameraGesture(camera);
  expect(gesture.down(1, 100, 100)).toBe(true);
  expect(gesture.down(2, 200, 100)).toBe(true);
  expect(gesture.down(3, 300, 100)).toBe(false);
  expect(gesture.move(2, 300, 100)).toBe(true);
  expect(camera.scale).toBe(2);
  expect(camera.x).toBe(-100);
  expect(camera.y).toBe(-100);
  expect((200 - camera.x) / camera.scale).toBe(150);
  gesture.up(1);
  expect(gesture.move(2, 310, 120)).toBe(true);
  expect(camera.x).toBe(-90);
  expect(camera.y).toBe(-80);
  expect(camera.scale).toBe(2);
  gesture.reset();
  expect(gesture.move(2, 320, 130)).toBe(false);
});

test("camera clamps scale while preserving zoom anchor", () => {
  const camera = new Camera();
  camera.zoom(150, 100, 150, 100, 100);
  expect(camera.scale).toBe(3);
  expect((150 - camera.x) / camera.scale).toBe(150);
  camera.zoom(150, 100, 150, 100, 0.0001);
  expect(camera.scale).toBe(0.01);
  expect((150 - camera.x) / camera.scale).toBeCloseTo(150);
});
