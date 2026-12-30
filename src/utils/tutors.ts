import type { PortableTextBlock } from '@portabletext/types';
import type { ParsedClass } from '../queries/Classes';
import type { Semester } from '../queries/Semester';
import type { StandardImageAsset } from '../types';
import { hasRegistrationLink } from './registration.ts';

export const PRIVATE_LESSONS = 'Private Lessons';
export const TUTOR_CLASS_TYPES = ['Choir', 'Dance', 'Drama'] as const;
const TUTOR_CLASS_TYPE_SET = new Set<string>(TUTOR_CLASS_TYPES);

export interface TutorCurrentClass {
  _id: string;
  title: string;
  class_type: string;
  semester: string;
  ages: { min: number; max: number };
  grades: { min: string; max: string };
  moreInfoLink: string;
  isOpenForRegistration: boolean;
  registrationLink?: string;
}

export interface RawTutor {
  _id: string;
  name: string;
  headshot?: StandardImageAsset | null;
  class_types?: string[] | null;
  bio?: PortableTextBlock[] | null;
}

export interface Tutor {
  _id: string;
  slug: string;
  name: string;
  headshot: StandardImageAsset | null;
  class_types: string[];
  offersPrivateLessons: boolean;
  bio: PortableTextBlock[];
  currentClasses: TutorCurrentClass[];
  hasOpenRegistration: boolean;
  openRegistrationCount: number;
}

export function sortClassTypes(classTypes?: string[] | null): string[] {
  if (!classTypes || classTypes.length === 0) return [];
  const unique = Array.from(new Set(classTypes.filter((type) => TUTOR_CLASS_TYPE_SET.has(type))));
  const orderMap = new Map<string, number>(TUTOR_CLASS_TYPES.map((type, idx) => [type, idx]));
  return unique.sort((a, b) => {
    const aIdx = orderMap.get(a) ?? Number.MAX_SAFE_INTEGER;
    const bIdx = orderMap.get(b) ?? Number.MAX_SAFE_INTEGER;
    if (aIdx !== bIdx) return aIdx - bIdx;
    return a.localeCompare(b);
  });
}

export function buildTutorSlug(name: string, id: string, usedSlugs?: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'tutor';

  if (!usedSlugs) return base;
  if (!usedSlugs.has(base)) {
    usedSlugs.add(base);
    return base;
  }

  const suffix = id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toLowerCase() || '2';
  let candidate = `${base}-${suffix}`;
  let counter = 2;
  while (usedSlugs.has(candidate)) {
    candidate = `${base}-${suffix}-${counter}`;
    counter += 1;
  }
  usedSlugs.add(candidate);
  return candidate;
}

export function normalizeRawTutors(rawTutors: RawTutor[]): Tutor[] {
  const usedSlugs = new Set<string>();
  const tutors: Tutor[] = [];

  for (const raw of rawTutors) {
    const rawTypes = raw.class_types ?? [];
    const classTypes = sortClassTypes(rawTypes);
    if (classTypes.length === 0) continue;

    tutors.push({
      _id: raw._id,
      slug: buildTutorSlug(raw.name, raw._id, usedSlugs),
      name: raw.name,
      headshot: raw.headshot ?? null,
      class_types: classTypes,
      offersPrivateLessons: rawTypes.includes(PRIVATE_LESSONS),
      bio: Array.isArray(raw.bio) ? raw.bio : [],
      currentClasses: [],
      hasOpenRegistration: false,
      openRegistrationCount: 0,
    });
  }

  return tutors;
}

export function attachCurrentClasses(
  tutors: Tutor[],
  semestersWithClasses: Array<{ semester: Semester; classes: ParsedClass[] }>
): Tutor[] {
  const classesByTutorId = new Map<string, Map<string, TutorCurrentClass>>();

  for (const { semester, classes } of semestersWithClasses) {
    for (const classItem of classes) {
      for (const instructor of classItem.instructors) {
        let tutorClasses = classesByTutorId.get(instructor._id);
        if (!tutorClasses) {
          tutorClasses = new Map();
          classesByTutorId.set(instructor._id, tutorClasses);
        }
        if (!tutorClasses.has(classItem._id)) {
          const canRegister = Boolean(classItem.isOpenForRegistration && hasRegistrationLink(classItem));
          tutorClasses.set(classItem._id, {
            _id: classItem._id,
            title: classItem.title,
            class_type: classItem.class_type,
            semester: semester.isPopup ? 'Pop-up' : semester.name,
            ages: classItem.ages,
            grades: classItem.grades,
            moreInfoLink: classItem.moreInfoLink,
            isOpenForRegistration: canRegister,
            registrationLink: canRegister ? classItem.registrationLink : undefined,
          });
        }
      }
    }
  }

  return tutors.map((tutor) => {
    const matched = classesByTutorId.get(tutor._id);
    const currentClasses = matched
      ? Array.from(matched.values()).sort((a, b) => {
          if (a.ages.min !== b.ages.min) return a.ages.min - b.ages.min;
          if (a.ages.max !== b.ages.max) return a.ages.max - b.ages.max;
          return a.title.localeCompare(b.title);
        })
      : [];
    const openRegistrationCount = currentClasses.filter((c) => c.isOpenForRegistration).length;
    return {
      ...tutor,
      currentClasses,
      openRegistrationCount,
      hasOpenRegistration: openRegistrationCount > 0,
    };
  });
}

export function collectAvailableClassTypes(tutors: Tutor[]): string[] {
  const present = new Set<string>();
  for (const tutor of tutors) {
    for (const type of tutor.class_types) {
      present.add(type);
    }
  }
  return sortClassTypes(Array.from(present));
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
