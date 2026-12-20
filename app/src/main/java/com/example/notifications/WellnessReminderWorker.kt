package com.example.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Posts generic, opt-in wellness reminders locally without uploading user reflections. */
class WellnessReminderWorker(appContext: Context, workerParams: WorkerParameters) :
  CoroutineWorker(appContext, workerParams) {
  override suspend fun doWork(): Result {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return Result.success()

    val kind = inputData.getString(KEY_KIND) ?: return Result.failure()
    val (title, body, notificationId) = when (kind) {
      KIND_MOOD -> Triple("A gentle mood check-in", "Take a moment to notice how you are feeling today.", 4101)
      KIND_JOURNAL -> Triple("A moment for reflection", "If it feels helpful, write down one thought from today.", 4102)
      else -> return Result.failure()
    }
    val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Wellness reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "Optional daily mood and journaling reminders"
        }
      )
    }
    NotificationManagerCompat.from(applicationContext).notify(
      notificationId,
      NotificationCompat.Builder(applicationContext, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .build()
    )
    return Result.success()
  }

  companion object {
    const val KEY_KIND = "reminder_kind"
    const val KIND_MOOD = "mood"
    const val KIND_JOURNAL = "journal"
    const val CHANNEL_ID = "soultalk_wellness_reminders"
  }
}

object WellnessReminderScheduler {
  private const val MOOD_WORK = "soultalk_daily_mood_reminder"
  private const val JOURNAL_WORK = "soultalk_daily_journal_reminder"

  fun sync(context: Context, notificationsEnabled: Boolean, moodEnabled: Boolean, journalEnabled: Boolean) {
    val manager = WorkManager.getInstance(context.applicationContext)
    if (!notificationsEnabled || !moodEnabled) manager.cancelUniqueWork(MOOD_WORK)
    else {
      val request = PeriodicWorkRequestBuilder<WellnessReminderWorker>(24, TimeUnit.HOURS)
        .setInitialDelay(12, TimeUnit.HOURS)
        .setInputData(Data.Builder().putString(WellnessReminderWorker.KEY_KIND, WellnessReminderWorker.KIND_MOOD).build())
        .build()
      manager.enqueueUniquePeriodicWork(MOOD_WORK, ExistingPeriodicWorkPolicy.UPDATE, request)
    }
    if (!notificationsEnabled || !journalEnabled) manager.cancelUniqueWork(JOURNAL_WORK)
    else {
      val request = PeriodicWorkRequestBuilder<WellnessReminderWorker>(24, TimeUnit.HOURS)
        .setInitialDelay(18, TimeUnit.HOURS)
        .setInputData(Data.Builder().putString(WellnessReminderWorker.KEY_KIND, WellnessReminderWorker.KIND_JOURNAL).build())
        .build()
      manager.enqueueUniquePeriodicWork(JOURNAL_WORK, ExistingPeriodicWorkPolicy.UPDATE, request)
    }
  }
}
