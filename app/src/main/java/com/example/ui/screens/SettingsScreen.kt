package com.example.ui.screens

import android.Manifest
import android.os.Build
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.data.database.CompanionProgressEntity
import com.example.data.database.UserEntity
import com.example.data.database.UserPreferencesEntity
import com.example.data.repository.CompanionRepository
import com.example.notifications.WellnessReminderScheduler
import com.example.ui.theme.*
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
  repository: CompanionRepository,
  onNavigateBack: () -> Unit,
  onLogout: () -> Unit
) {
  val scope = rememberCoroutineScope()
  val context = LocalContext.current
  var pendingReminderSchedule by remember { mutableStateOf<Triple<Boolean, Boolean, Boolean>?>(null) }
  val notificationPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    pendingReminderSchedule?.let { (all, mood, journal) ->
      if (granted) WellnessReminderScheduler.sync(context, all, mood, journal)
      pendingReminderSchedule = null
    }
  }
  fun syncReminderSchedule(all: Boolean, mood: Boolean, journal: Boolean) {
    if (!all) {
      WellnessReminderScheduler.sync(context, false, false, false)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      pendingReminderSchedule = Triple(all, mood, journal)
      notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    } else {
      WellnessReminderScheduler.sync(context, all, mood, journal)
    }
  }
  var user by remember { mutableStateOf<UserEntity?>(null) }
  var progress by remember { mutableStateOf<CompanionProgressEntity?>(null) }
  var preferences by remember { mutableStateOf<UserPreferencesEntity?>(null) }
  var showLogoutDialog by remember { mutableStateOf(false) }
  var languageMenuExpanded by remember { mutableStateOf(false) }
  var toneMenuExpanded by remember { mutableStateOf(false) }

  LaunchedEffect(repository) {
    repository.initializeUserPreferences()
    launch { repository.userFlow.collect { user = it } }
    launch { repository.progressFlow.collect { progress = it } }
    repository.getUserPreferencesFlow().collect { saved ->
      preferences = saved
      if (saved != null) {
        val permissionGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (permissionGranted || !saved.notifications_enabled) {
          WellnessReminderScheduler.sync(context, saved.notifications_enabled, saved.mood_reminders, saved.journal_reminders)
        }
      }
    }
  }

  Scaffold(
    containerColor = CalmingBackground,
    topBar = {
      TopAppBar(
        title = {
          Text("Settings", style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold, color = QuietCharcoal)
        },
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(Icons.Default.ArrowBack, "Back", tint = SageGreen, modifier = Modifier.size(24.dp))
          }
        },
        colors = TopAppBarDefaults.topAppBarColors(
          containerColor = PureWhite, scrolledContainerColor = PureWhite
        ),
        modifier = Modifier.shadow(2.dp)
      )
    }
  ) { paddingValues ->
    Column(
      modifier = Modifier.fillMaxSize().padding(paddingValues).padding(20.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
      SettingsProfileHeader(user, progress)

      SettingSection(title = "Notifications") {
        SettingToggle("All notifications", preferences?.notifications_enabled ?: true) {
          scope.launch {
            repository.updateNotificationsEnabled(it)
            syncReminderSchedule(it, preferences?.mood_reminders ?: true, preferences?.journal_reminders ?: true)
          }
        }
        SettingToggle("Mood reminders", preferences?.mood_reminders ?: true) {
          scope.launch {
            repository.updateMoodReminders(it)
            syncReminderSchedule(preferences?.notifications_enabled ?: true, it, preferences?.journal_reminders ?: true)
          }
        }
        SettingToggle("Journal reminders", preferences?.journal_reminders ?: true) {
          scope.launch {
            repository.updateJournalReminders(it)
            syncReminderSchedule(preferences?.notifications_enabled ?: true, preferences?.mood_reminders ?: true, it)
          }
        }
      }

      Text(
        "Daily reminders run on this device. Android may adjust delivery times to save battery.",
        style = MaterialTheme.typography.bodySmall,
        color = QuietCharcoal.copy(alpha = 0.6f)
      )

      SettingSection(title = "AI companion") {
        SettingToggle("AI memory", preferences?.ai_memory_enabled ?: true) {
          scope.launch { repository.updateAiMemoryEnabled(it) }
        }
        Box {
          SettingAction("AI personality", preferences?.ai_tone ?: "Gentle Friend", onClick = {
            toneMenuExpanded = true
          })
          DropdownMenu(expanded = toneMenuExpanded, onDismissRequest = { toneMenuExpanded = false }) {
            listOf("Gentle Friend", "Calm Listener", "Motivational Coach").forEach { tone ->
              DropdownMenuItem(text = { Text(tone) }, onClick = {
                toneMenuExpanded = false
                scope.launch { repository.updateAITone(tone) }
              })
            }
          }
        }
      }

      SettingSection(title = "Voice") {
        SettingToggle("Voice companion", preferences?.voice_enabled ?: true) {
          scope.launch { repository.updateVoiceEnabled(it) }
        }
      }

      SettingSection(title = "Language") {
        Box {
          SettingAction("App language", languageLabel(preferences?.language ?: user?.language ?: "en"), onClick = {
            languageMenuExpanded = true
          })
          DropdownMenu(expanded = languageMenuExpanded, onDismissRequest = { languageMenuExpanded = false }) {
            listOf("en" to "English", "mr" to "Marathi", "hi" to "Hindi", "auto" to "Auto-detect").forEach { (code, label) ->
              DropdownMenuItem(text = { Text(label) }, onClick = {
                languageMenuExpanded = false
                scope.launch { repository.updateLanguage(code) }
              })
            }
          }
        }
      }

      SettingSection(title = "Security") {
        SettingToggle("Biometric login preference", preferences?.biometric_enabled ?: false) {
          scope.launch { repository.updateBiometricEnabled(it) }
        }
        Text(
          "Biometric preference is saved on this device. Device-level authentication is required before enabling biometric sign-in.",
          style = MaterialTheme.typography.bodySmall,
          color = QuietCharcoal.copy(alpha = 0.65f)
        )
      }

      SettingSection(title = "Privacy") {
        Text(
          "Your chat history can be cleared from the chat screen. Signing out clears this device's local session and cached profile data; it does not delete your server account.",
          style = MaterialTheme.typography.bodySmall,
          color = QuietCharcoal.copy(alpha = 0.7f)
        )
        SettingAction("Sign out", onClick = { showLogoutDialog = true }, color = Color(0xFFEF5350))
      }
    }

    if (showLogoutDialog) {
      AlertDialog(
        onDismissRequest = { showLogoutDialog = false },
        title = { Text("Sign out of SoulTalk?") },
        text = { Text("Your local session will be cleared. Your SoulTalk account and server data will remain.") },
        confirmButton = {
          TextButton(onClick = {
            showLogoutDialog = false
            onLogout()
          }) { Text("Sign out", color = Color(0xFFEF5350)) }
        },
        dismissButton = {
          TextButton(onClick = { showLogoutDialog = false }) { Text("Cancel") }
        }
      )
    }
  }
}

private fun languageLabel(code: String): String = when (code) {
  "mr" -> "Marathi"
  "hi" -> "Hindi"
  "auto" -> "Auto-detect"
  else -> "English"
}

@Composable
fun SettingsProfileHeader(user: UserEntity?, progress: CompanionProgressEntity?) {
  val userName = user?.name?.takeIf { it.isNotBlank() } ?: "User"
  Card(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(20.dp),
    colors = CardDefaults.cardColors(containerColor = PureWhite)
  ) {
    Row(
      modifier = Modifier.padding(20.dp),
      horizontalArrangement = Arrangement.spacedBy(16.dp),
      verticalAlignment = Alignment.CenterVertically
    ) {
      Surface(modifier = Modifier.size(60.dp), shape = RoundedCornerShape(12.dp), color = SageGlow) {
        Box(contentAlignment = Alignment.Center) {
          Text(userName.firstOrNull()?.uppercase() ?: "U",
            style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, color = SageGreen)
        }
      }
      Column {
        Text(userName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = QuietCharcoal)
        Text("Level ${progress?.level ?: 1} • ${user?.companion_name ?: "Wolfie"}",
          style = MaterialTheme.typography.bodyMedium, color = QuietCharcoal.copy(alpha = 0.7f))
      }
    }
  }
}

@Composable
fun SettingSection(title: String, content: @Composable ColumnScope.() -> Unit) {
  Card(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(20.dp),
    colors = CardDefaults.cardColors(containerColor = PureWhite),
    elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
  ) {
    Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
      Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = QuietCharcoal)
      content()
    }
  }
}

@Composable
fun SettingToggle(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically
  ) {
    Text(label, style = MaterialTheme.typography.bodyMedium, color = QuietCharcoal, fontWeight = FontWeight.Medium)
    Switch(
      checked = checked,
      onCheckedChange = onCheckedChange,
      colors = SwitchDefaults.colors(
        checkedThumbColor = PureWhite,
        checkedTrackColor = SageGreen,
        uncheckedThumbColor = PureWhite,
        uncheckedTrackColor = SoftSlate.copy(alpha = 0.4f)
      )
    )
  }
}

@Composable
fun SettingAction(label: String, value: String? = null, onClick: () -> Unit, color: Color = QuietCharcoal) {
  Row(
    modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 2.dp),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically
  ) {
    Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = color)
    Row(verticalAlignment = Alignment.CenterVertically) {
      if (value != null) {
        Text(value, style = MaterialTheme.typography.bodySmall, color = QuietCharcoal.copy(alpha = 0.65f))
        Spacer(Modifier.width(6.dp))
      }
      Icon(Icons.Default.ChevronRight, contentDescription = null, tint = color.copy(alpha = 0.4f))
    }
  }
}
