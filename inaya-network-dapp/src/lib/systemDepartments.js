// src/lib/systemDepartments.js -- two departments are made by Inaya itself, not by the company: one holds the files saved through
// the S3 and Azure storage screens, the other holds the files of the automatic recovery tests. Nobody files a task, an invoice or a
// person under them, so every list a person chooses from leaves them out. Their files and access rules are not changed by this.
// No imports: used by server code and screens.

export const S3_DEPARTMENT = "S3/Azure Compatible Storage (System)";
export const RESILIENCE_DEPARTMENT = "Resilience Testing (System)";
export const SYSTEM_DEPARTMENTS = [S3_DEPARTMENT, RESILIENCE_DEPARTMENT];

/** Add to a departments query to get only the company's own departments. */
export const OWN_DEPARTMENTS = { name: { $nin: SYSTEM_DEPARTMENTS } };
export const isSystemDepartment = (d) => SYSTEM_DEPARTMENTS.includes(d?.name);
/** The name people see where the storage department must still be shown (the file browser). */
export const departmentLabel = (d) => (d?.name === S3_DEPARTMENT ? "S3 and Azure storage" : d?.name);
