/**
 * Keep the first item for each key. Used where a student may hold more than one
 * enrollment row for the same course (e.g. one per academic year), so lists,
 * rosters and notifications never show or send the same thing twice.
 */
const idOf = (v) => String(v?._id || v || '');

const uniqueBy = (list, keyFn) => {
    const seen = new Set();
    return (list || []).filter((item) => {
        const k = keyFn(item);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
};

const uniqueByCourse = (enrollments) => uniqueBy(enrollments, (e) => idOf(e.course));
const uniqueByStudent = (enrollments) => uniqueBy(enrollments, (e) => idOf(e.student));

module.exports = { uniqueBy, uniqueByCourse, uniqueByStudent, idOf };
