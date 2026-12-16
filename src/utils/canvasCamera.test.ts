import { describe, expect, it } from 'vitest';
import { clampWheelPan, getDragScrollVelocity, getWheelPanLimits } from './canvasCamera';

describe('wheel pan limits', () => {
  it('keeps a margin beyond tall content at different zoom levels', () => {
    expect(getWheelPanLimits({ top: 200, bottom: 1200 }, 600, 1)).toEqual({ min: -680, max: -120 });
    expect(getWheelPanLimits({ top: -100, bottom: 1500 }, 600, 0.5)).toEqual({ min: -230, max: 130 });
  });

  it('keeps short or empty sheets bounded without excluding their content', () => {
    expect(getWheelPanLimits({ top: 100, bottom: 200 }, 600, 1)).toEqual({ min: -20, max: 320 });
    expect(getWheelPanLimits(null, 600, 1)).toEqual({ min: -80, max: 80 });
  });

  it('stops at the bounds and lets an out-of-bounds camera move back without jumping', () => {
    const limits = { min: -680, max: -120 };
    expect(clampWheelPan(-200, -1000, limits)).toBe(-680);
    expect(clampWheelPan(-200, 1000, limits)).toBe(-120);
    expect(clampWheelPan(-750, -50, limits)).toBe(-750);
    expect(clampWheelPan(-750, 30, limits)).toBe(-720);
    expect(clampWheelPan(-50, 30, limits)).toBe(-50);
    expect(clampWheelPan(-50, -30, limits)).toBe(-80);
  });
});

describe('drag edge scrolling', () => {
  it('scrolls in the correct direction with speed increasing toward each edge', () => {
    expect(getDragScrollVelocity(300, 100, 700)).toBe(0);
    expect(getDragScrollVelocity(136, 100, 700)).toBe(300);
    expect(getDragScrollVelocity(100, 100, 700)).toBe(600);
    expect(getDragScrollVelocity(664, 100, 700)).toBe(-300);
    expect(getDragScrollVelocity(720, 100, 700)).toBe(-600);
  });
});
