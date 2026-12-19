import { Queue } from "bullmq";
import IORedis from "ioredis";

/**
 * Web-side handles onto the worker's BullMQ queues — used for enqueueing
 * (import jobs) and reading live queue health for /admin.
 */

const globalForQueues = globalThis as unknown as { queues?: Map<string, Queue> };

function connection(): IORedis {
  return new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });
}

const QUEUE_NAMES = ["ingest", "transcode", "lyrics", "enrich", "import"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export function getQueue(name: QueueName): Queue {
  if (!globalForQueues.queues) globalForQueues.queues = new Map();
  let q = globalForQueues.queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: connection() });
    globalForQueues.queues.set(name, q);
  }
  return q;
}

export async function enqueueImport(importJobId: string, userId?: string): Promise<void> {
  await getQueue("import").add("import", { importJobId, userId });
}

export async function enqueueIngest(trackId: string): Promise<void> {
  await getQueue("ingest").add("ingest", { trackId }, { jobId: `ingest-${trackId}` });
}

export async function enqueueLyrics(trackId: string, withAnnotations = false): Promise<void> {
  await getQueue("lyrics").add("lyrics", { trackId, withAnnotations });
}

export type QueueHealthRow = {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
};

export async function queueHealth(): Promise<QueueHealthRow[]> {
  const out: QueueHealthRow[] = [];
  for (const name of QUEUE_NAMES) {
    const q = getQueue(name);
    const counts = await q.getJobCounts("waiting", "active", "delayed", "completed", "failed");
    out.push({
      name,
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
    });
  }
  return out;
}

export async function recentFailed(name: QueueName, limit = 20) {
  const q = getQueue(name);
  const jobs = await q.getFailed(limit);
  return jobs.map((j) => ({
    id: j.id,
    data: j.data,
    failedReason: j.failedReason,
    attemptsMade: j.attemptsMade,
    finishedOn: j.finishedOn,
  }));
}

export async function retryJob(name: QueueName, jobId: string): Promise<boolean> {
  const q = getQueue(name);
  const job = await q.getJob(jobId);
  if (!job) return false;
  await job.retry();
  return true;
}