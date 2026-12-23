import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PublicRegisterDto } from '../dto/public-register.dto';
import { ValidRoles } from '../interfaces/valid-roles';

const validationOptions = { whitelist: true, forbidNonWhitelisted: true };

describe('PublicRegisterDto validation', () => {
  it('accepts a complete public registration payload', async () => {
    const dto = plainToInstance(PublicRegisterDto, {
      email: 'new@example.test',
      username: 'new-user',
      password: 'Password1',
      confirmPassword: 'Password1',
      turnstileToken: 'turnstile-token',
    });

    await expect(validate(dto, validationOptions)).resolves.toHaveLength(0);
  });

  it('rejects a password confirmation that does not match', async () => {
    const dto = plainToInstance(PublicRegisterDto, {
      email: 'new@example.test',
      username: 'new-user',
      password: 'Password1',
      confirmPassword: 'Password2',
      turnstileToken: 'turnstile-token',
    });

    const errors = await validate(dto, validationOptions);
    expect(errors.map(({ property }) => property)).toContain('confirmPassword');
  });

  it.each([
    [
      'missing confirmation',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        turnstileToken: 'turnstile-token',
      },
    ],
    [
      'invalid email',
      {
        email: 'invalid',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: 'turnstile-token',
      },
    ],
    [
      'weak password',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'weak',
        confirmPassword: 'weak',
        turnstileToken: 'turnstile-token',
      },
    ],
    [
      'short username',
      {
        email: 'new@example.test',
        username: 'abc',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: 'turnstile-token',
      },
    ],
    [
      'missing turnstile token',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      },
    ],
    [
      'empty turnstile token',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: '',
      },
    ],
    [
      'oversized turnstile token',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: 'a'.repeat(2049),
      },
    ],
    [
      'non-string turnstile token',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: 123,
      },
    ],
  ])('rejects %s', async (_label, payload) => {
    const dto = plainToInstance(PublicRegisterDto, payload);

    await expect(validate(dto, validationOptions)).resolves.not.toHaveLength(0);
  });

  it.each(['role', 'roles', 'isActive', 'dashboardConfig'])(
    'rejects non-registration field %s',
    async (field) => {
      const dto = plainToInstance(PublicRegisterDto, {
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        turnstileToken: 'turnstile-token',
        [field]:
          field === 'roles'
            ? [ValidRoles.superadmin]
            : field === 'isActive'
              ? true
              : field === 'dashboardConfig'
                ? [{ id: 'news', enabled: true }]
                : ValidRoles.superadmin,
      });

      const errors = await validate(dto, validationOptions);
      expect(errors.map(({ property }) => property)).toContain(field);
    },
  );
});
