import type { APIRoute, GetStaticPaths } from 'astro';
import type { ParsedClass } from '~/queries/Classes';
import type { Semester } from '~/queries/Semester';
import { fetchAll } from '~/queries/SemesterWithClasses';
import { generateBlockSchedulePdf } from '~/utils/blockSchedulePdf';

interface Props {
  semester: Semester;
  classes: ParsedClass[];
}

export const getStaticPaths: GetStaticPaths = async () => {
  const semesters = await fetchAll({});
  return semesters
    .filter(
      ({ semester, classes }) => !semester.isPopup && classes.some((c) => c.classTimes?.start && c.classTimes?.end)
    )
    .map(({ semester, classes }) => ({
      params: { semester: semester.slug },
      props: { semester, classes },
    }));
};

export const GET: APIRoute<Props> = async ({ props }) => {
  const pdfBuffer = await generateBlockSchedulePdf(props.semester, props.classes);
  return new Response(new Uint8Array(pdfBuffer), {
    headers: {
      'Content-Type': 'application/pdf',
    },
  });
};
