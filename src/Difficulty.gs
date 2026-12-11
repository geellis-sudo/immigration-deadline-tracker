/**
 * Visa Tracker: how far ahead, and how often, to remind.
 *
 * Reminders ESCALATE while an item is not done: the closer the deadline, the
 * more often it appears in the daily reminder email. They stop as soon as the
 * item is done.
 *
 * startLeadDays  A separate "Start: ..." calendar entry is placed this many
 *                days before the deadline (complex and moderate tasks only).
 * escalation     Bands. Inside a band ("within N days of the deadline") the
 *                item is in the digest every `every` days, counting down to the
 *                deadline. The narrowest band that contains the day applies.
 * popupDays      Calendar pop-ups, in days before the deadline. Google allows
 *                at most 5 and at most 28 days ahead; the digest does the rest.
 *
 * CRITICAL items (steps marked critical: true, such as registering after
 * arrival) use vtCriticalEscalation_() instead: they start earlier, go daily a
 * week out, and keep reminding every day while overdue until marked done.
 */
function vtTiers_() {
  return {
    complex: {
      label: 'Complex: third parties, apostilles, translations, housing, certificates',
      startLeadDays: 42,
      escalation: [{ within: 42, every: 7 }, { within: 14, every: 3 }, { within: 7, every: 2 }, { within: 3, every: 1 }],
      popupDays: [28, 14, 7, 2, 1]
    },
    moderate: {
      label: 'Moderate: prepare and file an application, book an appointment',
      startLeadDays: 21,
      escalation: [{ within: 21, every: 7 }, { within: 10, every: 3 }, { within: 5, every: 2 }, { within: 2, every: 1 }],
      popupDays: [14, 7, 3, 1]
    },
    simple: {
      label: 'Simple: a form, a payment, an upload, a phone call',
      startLeadDays: 0,
      escalation: [{ within: 7, every: 3 }, { within: 2, every: 1 }],
      popupDays: [7, 3, 1]
    },
    milestone: {
      label: 'Milestone or appointment (something that happens, not a task)',
      startLeadDays: 0,
      escalation: [{ within: 7, every: 7 }, { within: 3, every: 1 }],
      popupDays: [3, 1]
    }
  };
}

/** Extra escalation for critical items (missing them can cost the permit).
 *  Added to the item's own tier, so the more frequent schedule always wins. */
function vtCriticalEscalation_() {
  return {
    escalation: [{ within: 28, every: 7 }, { within: 14, every: 2 }, { within: 7, every: 1 }],
    popupDays: [14, 7, 3, 2, 1]
  };
}

/** Should an open item with n days left appear in today's digest? */
function vtEscalationHit_(bands, n) {
  if (n < 0) return false;
  // Of the bands that contain n, the most frequent one wins (critical items
  // combine their tier's bands with the critical bands).
  var band = null;
  bands.forEach(function (b) {
    if (n > b.within) return;
    if (!band || b.every < band.every || (b.every === band.every && b.within < band.within)) band = b;
  });
  if (!band) return false;
  return (band.within - n) % band.every === 0; // counted down from the band's start
}

function vtMaxWithin_(bands) {
  return bands.reduce(function (m, b) { return Math.max(m, b.within); }, 0);
}
