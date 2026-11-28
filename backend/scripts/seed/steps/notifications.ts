/**
 * Lets the reminder job fire for the open tasks whose reminder has passed or is close, then leaves
 * a mixed inbox: most people keep a few unread, Hank has read everything.
 */
import { listNotifications, markAllNotificationsRead, markNotification } from "../../../src/services/notificationService.js";
import { runReminderCheck } from "../../../src/services/reminderJob.js";
import type { SeedContext } from "../context.js";
import { peopleKeys } from "../data/people.js";

export async function seedNotifications({ sql, person }: SeedContext): Promise<void> {
  await runReminderCheck(sql);

  for (const key of peopleKeys) {
    const user = person(key);
    if (key === "hank") {
      await markAllNotificationsRead(sql, user.row);
      continue;
    }
    const page = await listNotifications(sql, user.row, { unreadOnly: false, limit: 200 });
    for (const notification of page.notifications) {
      if (notification.id % 3 === 0) await markNotification(sql, user.row, notification.id, true);
    }
  }
}
