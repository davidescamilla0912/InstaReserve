import { hashPassword, verifyPassword } from './password';

describe('password (scrypt)', () => {
  it('verifica la contraseña correcta y rechaza otra', async () => {
    const h = await hashPassword('una-clave-larga-1');
    expect(h.startsWith('scrypt$32768$8$1$')).toBe(true);
    await expect(verifyPassword('una-clave-larga-1', h)).resolves.toBe(true);
    await expect(verifyPassword('una-clave-larga-2', h)).resolves.toBe(false);
  });

  it('usa sal aleatoria: el mismo texto produce hashes distintos', async () => {
    expect(await hashPassword('x'.repeat(12))).not.toBe(await hashPassword('x'.repeat(12)));
  });

  it('rechaza hashes con formato desconocido', async () => {
    await expect(verifyPassword('abc', 'bcrypt$whatever')).resolves.toBe(false);
  });
});
