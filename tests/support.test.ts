import assert from 'node:assert';
import { DEFAULT_SUPPORT_EMAIL, emailFeedbackUrl, gmailFeedbackUrl, readSupportContact } from '../src/lib/support';

// Without any setting the support email is used; a setting on the host still wins.
assert.strictEqual(readSupportContact({}).email, DEFAULT_SUPPORT_EMAIL);
assert.strictEqual(readSupportContact({ VITE_SUPPORT_EMAIL: 'x@example.com' }).email, 'x@example.com');
assert.strictEqual(readSupportContact({ VITE_SUPPORT_EMAIL: 'not an email' }).email, DEFAULT_SUPPORT_EMAIL);
const c = readSupportContact({});
assert.ok(emailFeedbackUrl(c, 'en').startsWith('mailto:' + DEFAULT_SUPPORT_EMAIL + '?'));
assert.ok(gmailFeedbackUrl(c, 'en').startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(DEFAULT_SUPPORT_EMAIL)));
// No accounting data in the note.
assert.ok(!/amount|invoice|customer/i.test(decodeURIComponent(gmailFeedbackUrl(c, 'en').split('body=')[1])));
console.log('Support contact checks passed');
