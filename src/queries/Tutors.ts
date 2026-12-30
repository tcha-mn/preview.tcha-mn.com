import groq from 'groq';
import { makeDataAccess, type BaseQueryOptions } from './sanity';
import { normalizeRawTutors, TUTOR_CLASS_TYPES, type RawTutor, type Tutor } from '../utils/tutors';

const ALLOWED_TYPES_GROQ = JSON.stringify(TUTOR_CLASS_TYPES);

const QUERY = ({ picture }: BaseQueryOptions) => groq`
*[_type == "instructor" && active != false && defined(class_types) && count(class_types[@ in ${ALLOWED_TYPES_GROQ}]) > 0] | order(name) {
  _id,
  name,
  ${picture('headshot')},
  class_types,
  "bio": coalesce(bio, class_type_bio[0].bio)
}
`;

export const fetchAll = makeDataAccess<Tutor[], RawTutor[]>(QUERY, normalizeRawTutors);
