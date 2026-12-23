#!/usr/bin/python3
"""Read bounded time ranges from explicitly registered ForgeDesk collectors."""

import datetime as dt
import json
import os
import socket
import time
from pathlib import Path
import re
import sys
import uuid

REGISTRY = Path("/etc/forgedesk/project-monitor.d")
RANGES = {"1h": (1, 60), "24h": (24, 60), "7d": (168, 300), "30d": (720, 900)}
MAX_FILE_BYTES = 16 * 1024 * 1024


def registered_source(project):
    config = REGISTRY / f"{project}.json"
    if not config.is_file():
        return None
    source = json.loads(config.read_text())
    source_id = str(uuid.UUID(source["source_id"]))
    directory = Path(source["directory"]).resolve()
    if not directory.is_relative_to(Path("/var/log")) or not directory.is_dir():
        raise ValueError("Invalid collector directory")
    return source_id, directory


def matching_records(directory, project, days):
    for day in days:
        file = directory / (day.isoformat() + ".jsonl")
        if file.is_symlink() or not file.is_file():
            continue
        if file.stat().st_size > MAX_FILE_BYTES:
            raise ValueError("Collector file exceeds size limit")
        with file.open() as stream:
            for line in stream:
                try:
                    row = json.loads(line)
                    at = dt.datetime.fromisoformat(row["at"])
                    if at.tzinfo is None or row.get("compose_project") != project:
                        continue
                except (ValueError, KeyError, TypeError):
                    # A sampler may be appending a line while it is being read.
                    continue
                yield at, row


def envelope(project, source_id, rows, range_key, now):
    hours, bucket_seconds = RANGES[range_key]
    since = now - dt.timedelta(hours=hours)
    buckets = {}
    latest_at = None
    latest = None
    for at, row in rows:
        if at > now + dt.timedelta(seconds=15):
            continue
        if latest_at is None or at >= latest_at:
            latest_at, latest = at, row
        if at < since:
            continue
        bucket = int(at.timestamp()) // bucket_seconds
        cpu = row["cpu_avg_vcpu"]
        memory = row["memory_bytes"]
        disk = row["disk"]
        point = buckets.get(bucket)
        if point is None:
            buckets[bucket] = {"at": at.isoformat(), "compose_project": project, "cpu_avg_vcpu": cpu, "memory_bytes": memory, "disk": disk}
            continue
        # Keep peaks in wide time ranges while preserving missing buckets.
        if cpu is not None and (point["cpu_avg_vcpu"] is None or cpu > point["cpu_avg_vcpu"]):
            point["cpu_avg_vcpu"] = cpu
        if memory is not None and (point["memory_bytes"] is None or memory > point["memory_bytes"]):
            point["memory_bytes"] = memory
        if disk is not None and (point["disk"] is None or disk["at"] > point["disk"]["at"]):
            point["disk"] = disk
    return {
        "sourceId": source_id,
        "composeProject": project,
        "latest": latest,
        "points": [buckets[b] for b in sorted(buckets)],
        "bucketSeconds": bucket_seconds,
    }


def cpu_counters():
    lines = Path("/proc/stat").read_text().splitlines()
    counters = [int(field) for field in lines[0].split()[1:9]]
    return sum(counters), sum(counters[3:5]), sum(bool(re.match(r"^cpu\d+\s", line)) for line in lines)


def host_snapshot():
    start, idle_start, _ = cpu_counters()
    time.sleep(0.5)
    end, idle_end, cpu_count = cpu_counters()
    delta = end - start
    if delta <= 0:
        raise RuntimeError("CPU counters did not advance")
    memory = {line.split()[0].rstrip(":"): int(line.split()[1]) * 1024
              for line in Path("/proc/meminfo").read_text().splitlines()
              if line.startswith(("MemTotal:", "MemAvailable:"))}
    root = os.statvfs("/")
    return {
        "scope": "server",
        "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "hostname": socket.gethostname(),
        "cpuPercent": round(max(0, min(100, (1 - (idle_end - idle_start) / delta) * 100)), 2),
        "cpuCount": cpu_count,
        "memoryUsedBytes": max(0, memory["MemTotal"] - memory["MemAvailable"]),
        "memoryTotalBytes": memory["MemTotal"],
        "rootUsedBytes": (root.f_blocks - root.f_bfree) * root.f_frsize,
        "rootTotalBytes": root.f_blocks * root.f_frsize,
        "uptimeSeconds": int(float(Path("/proc/uptime").read_text().split()[0])),
    }


def main():
    if sys.argv[1:] == ["--host"]:
        print(json.dumps(host_snapshot(), separators=(",", ":")))
        return
    if len(sys.argv) != 3:
        raise SystemExit("Usage: forgedesk-project-monitor COMPOSE_PROJECT RANGE")
    project, range_key = sys.argv[1:]
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", project) or range_key not in RANGES:
        raise SystemExit("Invalid project or range")
    source = registered_source(project)
    if source is None:
        print(json.dumps({"error": "unregistered"}))
        return
    source_id, directory = source
    now = dt.datetime.now(dt.timezone.utc)
    days = [now.date() - dt.timedelta(days=age) for age in range(30)]
    hours, _ = RANGES[range_key]
    start = (now - dt.timedelta(hours=hours)).date()
    current_days = [day for day in reversed(days) if day >= start]
    result = envelope(project, source_id, matching_records(directory, project, current_days), range_key, now)
    if result["latest"] is None:
        # Older days only need to be checked if the configured range has no current samples.
        for day in (day for day in days if day < start):
            rows = matching_records(directory, project, [day])
            older = envelope(project, source_id, rows, range_key, now)
            if older["latest"] is not None:
                result["latest"] = older["latest"]
                break
    print(json.dumps(result, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
