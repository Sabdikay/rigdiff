// Import this first in any test that runs Git. A Git hook or an outer script can export GIT_DIR and
// similar variables, and Git would then use that repository instead of the test's temporary one.
for (const name of Object.keys(process.env)) if (name.startsWith("GIT_")) delete process.env[name];
