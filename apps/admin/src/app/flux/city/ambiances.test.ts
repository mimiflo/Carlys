import { describe, expect, it } from 'vitest';
import { autoAmbiance } from './ambiances';

describe('autoAmbiance', () => {
  it('suit la course du soleil de l’heure locale', () => {
    expect(autoAmbiance(new Date(2026, 5, 21, 13, 0))).toBe('jour');
    expect(autoAmbiance(new Date(2026, 5, 21, 2, 0))).toBe('nuit');
    expect(autoAmbiance(new Date(2026, 11, 18, 12, 30))).toBe('jour');
    expect(autoAmbiance(new Date(2026, 11, 18, 23, 0))).toBe('nuit');
  });

  it('passe par le soir autour du coucher du soleil, plus tôt en hiver', () => {
    expect(autoAmbiance(new Date(2026, 11, 18, 17, 0))).toBe('soir');
    expect(autoAmbiance(new Date(2026, 5, 21, 17, 0))).toBe('jour');
  });
});
