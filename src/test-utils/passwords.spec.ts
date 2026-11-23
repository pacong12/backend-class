import { passwordProblems } from '../auth/password-policy.js';
import { testPassword } from './passwords.js';

it('testPassword selalu memenuhi aturan password (20.000 percobaan)', { timeout: 30_000 }, () => {
  for (let i = 0; i < 20_000; i++) {
    const v = testPassword();
    expect(passwordProblems(v)).toEqual([]);
  }
});
