package org.alahsan.hafizulwaqt.call;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.concurrent.TimeUnit;

/** Every 15 minutes (Android's minimum) and on demand: mirror upcoming AI calls into alarms. */
public class CallSyncWorker extends Worker {
    public CallSyncWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    @NonNull @Override
    public Result doWork() {
        if (!CallStore.linked(getApplicationContext())) return Result.success();
        return CallScheduler.sync(getApplicationContext()) ? Result.success() : Result.retry();
    }

    private static Constraints net() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    }

    public static void schedule(Context c) {
        if (!CallStore.linked(c)) return;
        WorkManager wm = WorkManager.getInstance(c);
        wm.enqueueUniquePeriodicWork("hw-ai-call-sync", ExistingPeriodicWorkPolicy.KEEP,
                new PeriodicWorkRequest.Builder(CallSyncWorker.class, 15, TimeUnit.MINUTES).setConstraints(net()).build());
        now(c);
    }

    public static void now(Context c) {
        if (!CallStore.linked(c)) return;
        WorkManager.getInstance(c).enqueueUniqueWork("hw-ai-call-sync-now", ExistingWorkPolicy.REPLACE,
                new OneTimeWorkRequest.Builder(CallSyncWorker.class).setConstraints(net()).build());
    }
}
