export type RegistrableClass<T extends { registrationLink?: string }> = T & {
  registrationLink: string;
};

export const HAS_REGISTRATION_LINK_GROQ_FILTER = `(
  (defined(connect_class_id) && connect_class_id != "" && connect_class_id != 0)
  || (defined(registration_link) && registration_link != "")
)`;

export function resolveRegistrationLink(
  connectClassId?: number | string | null,
  registrationLink?: string | null
): string | undefined {
  if (typeof connectClassId === 'number') {
    if (Number.isFinite(connectClassId) && connectClassId > 0) {
      return `https://www.care.com/connect/tcha/series/${connectClassId}`;
    }
  } else if (typeof connectClassId === 'string') {
    const trimmedId = connectClassId.trim();
    if (trimmedId && trimmedId !== '0') {
      return `https://www.care.com/connect/tcha/series/${trimmedId}`;
    }
  }

  const trimmedLink = typeof registrationLink === 'string' ? registrationLink.trim() : '';
  return trimmedLink || undefined;
}

export function hasRegistrationLink<T extends { registrationLink?: string }>(
  classItem: T
): classItem is RegistrableClass<T> {
  return typeof classItem.registrationLink === 'string' && classItem.registrationLink.trim().length > 0;
}

export function filterRegistrableClasses<T extends { registrationLink?: string }>(
  classes: T[]
): RegistrableClass<T>[] {
  return classes.filter(hasRegistrationLink);
}
