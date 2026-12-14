import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

type TopLinkKind = 'article' | 'instagram';

function isAllowedTopUrl(value: unknown, kind: TopLinkKind): boolean {
  if (typeof value !== 'string') return false;

  try {
    const url = new URL(value);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !url.hostname ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return false;
    }

    const hostname = url.hostname.toLowerCase();
    if (kind === 'article') {
      return (
        hostname === 'riffvalley.es' || hostname.endsWith('.riffvalley.es')
      );
    }

    return hostname === 'instagram.com' || hostname.endsWith('.instagram.com');
  } catch {
    return false;
  }
}

function IsTopUrl(kind: TopLinkKind, options?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: `is${kind}TopUrl`,
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          return isAllowedTopUrl(value, kind);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be an absolute HTTP or HTTPS URL on an allowed host`;
        },
      },
    });
  };
}

export function IsArticleTopUrl(options?: ValidationOptions) {
  return IsTopUrl('article', options);
}

export function IsInstagramTopUrl(options?: ValidationOptions) {
  return IsTopUrl('instagram', options);
}
