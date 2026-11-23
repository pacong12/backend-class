import { passwordProblems } from '../auth/password-policy.js';
import { testPassword } from './passwords.js';

it('testPassword selalu memenuhi aturan password (10.000 percobaan)', () => {
  for (let i = 0; i < 10_000; i++) {
    const v = testPassword();
    expect(passwordProblems(v)).toEqual([]);
  }
});
