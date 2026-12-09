package org.alahsan.hafizulwaqt.call

import android.content.Context
import android.net.Uri
import android.os.Build
import android.telecom.DisconnectCause
import android.util.Log
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/**
 * Android Core-Telecom: registers each HAFIZUL WAQT AI call as a self-managed VoIP call, so the
 * system knows a call is ringing / active (audio focus, Bluetooth headsets, car displays, other
 * calls on hold). Caller: "HAFIZUL WAQT", address 09000000000 under the app's own URI scheme —
 * a virtual system ID, not a dialable phone number. Android 8+ only; older phones still get
 * the notification and call screens.
 */
object HwTelecom {
    private const val TAG = "HwTelecom"
    private const val ANSWER = 1
    private const val DECLINE = 2
    private const val MISSED = 3
    private const val END = 4
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val calls = ConcurrentHashMap<String, Channel<Int>>()

    @JvmStatic
    fun incoming(ctx: Context, id: String, title: String?) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || calls.containsKey(id)) return
        val app = ctx.applicationContext
        val cmd = Channel<Int>(8)
        calls[id] = cmd
        scope.launch {
            try {
                val cm = CallsManager(app)
                cm.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
                val name = if (title.isNullOrBlank()) CallStore.CALLER_NAME else "${CallStore.CALLER_NAME} · $title"
                val attrs = CallAttributesCompat(
                    name, Uri.fromParts("hafizulwaqt", CallStore.CALLER_ID, null),
                    CallAttributesCompat.DIRECTION_INCOMING, CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
                    CallAttributesCompat.SUPPORTS_SET_INACTIVE,
                )
                cm.addCall(
                    attrs,
                    onAnswer = { _ -> IncomingCall.answerFromSystem(app, id) },
                    onDisconnect = { _ -> IncomingCall.endedBySystem(app, id) },
                    onSetActive = { },
                    onSetInactive = { },
                ) {
                    // CallControlScope is a CoroutineScope: listen for this call's commands.
                    launch {
                        for (c in cmd) {
                            if (c == ANSWER) {
                                answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL)
                            } else {
                                val cause = when (c) {
                                    DECLINE -> DisconnectCause.REJECTED
                                    MISSED -> DisconnectCause.MISSED
                                    else -> DisconnectCause.LOCAL
                                }
                                disconnect(DisconnectCause(cause))
                                break
                            }
                        }
                    }
                }
            } catch (e: Throwable) {
                // Telecom unavailable or refused (e.g. another call): the app's own screens still work.
                Log.w(TAG, "telecom call not registered: ${e.message}")
            } finally {
                calls.remove(id)
            }
        }
    }

    @JvmStatic fun answered(id: String) { calls[id]?.trySend(ANSWER) }
    @JvmStatic fun declined(id: String) { calls[id]?.trySend(DECLINE) }
    @JvmStatic fun missed(id: String) { calls[id]?.trySend(MISSED) }
    @JvmStatic fun ended(id: String) { calls[id]?.trySend(END) }
}
