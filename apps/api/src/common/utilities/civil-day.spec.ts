import { dayKeyInZone } from './civil-day';

describe('dayKeyInZone', () => {
  const instant = new Date('2026-11-13T23:30:00Z');

  it('rend le jour civil du fuseau, appel après appel (formateur gardé)', () => {
    for (let passe = 0; passe < 3; passe += 1) {
      expect(dayKeyInZone(instant, 'Europe/Paris')).toBe('2026-11-14');
      expect(dayKeyInZone(instant, 'America/Montreal')).toBe('2026-11-13');
      expect(dayKeyInZone(instant, 'UTC')).toBe('2026-11-13');
    }
  });

  it('se replie sur UTC pour un fuseau inconnu, sans le garder', () => {
    for (let passe = 0; passe < 2; passe += 1) {
      expect(dayKeyInZone(instant, 'Mars/Olympus')).toBe('2026-11-13');
    }
  });
});
