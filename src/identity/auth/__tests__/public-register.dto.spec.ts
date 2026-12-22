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
    });

    await expect(validate(dto, validationOptions)).resolves.toHaveLength(0);
  });

  it('rejects a password confirmation that does not match', async () => {
    const dto = plainToInstance(PublicRegisterDto, {
      email: 'new@example.test',
      username: 'new-user',
      password: 'Password1',
      confirmPassword: 'Password2',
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
      },
    ],
    [
      'invalid email',
      {
        email: 'invalid',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      },
    ],
    [
      'weak password',
      {
        email: 'new@example.test',
        username: 'new-user',
        password: 'weak',
        confirmPassword: 'weak',
      },
    ],
    [
      'short username',
      {
        email: 'new@example.test',
        username: 'abc',
        password: 'Password1',
        confirmPassword: 'Password1',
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
