#!/usr/bin/env python3
"""Fetch Knesset OData snapshot -> apps/knesset-today/data.json.

The Knesset API has no CORS, so the static app cannot call it from the
browser. A scheduled workflow runs this every 15 minutes and commits
the JSON; the app reads ./data.json. No model involved.
"""
import json, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = "https://knesset.gov.il/OdataV4/ParliamentInfo"
IL = timezone(timedelta(hours=2))  # close enough; dates only
OUT = Path(__file__).resolve().parent.parent / "apps/knesset-today/data.json"

def get(entity, **params):
    q = "&".join(f"${k}={urllib.parse.quote(str(v), safe=':,()')}"
                 for k, v in params.items())
    req = urllib.request.Request(f"{BASE}/{entity}?{q}",
                                 headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)["value"]

def main():
    now = datetime.now(IL)
    today = now.strftime("%Y-%m-%d")
    tomorrow = (now + timedelta(days=1)).strftime("%Y-%m-%d")
    day = lambda d: f"{d}T00:00:00+02:00"

    sessions = get("KNS_CommitteeSession",
        filter=f"StartDate ge {day(today)} and StartDate lt {day(tomorrow)}",
        orderby="StartDate", top=100)
    cmt_ids = sorted({s["CommitteeID"] for s in sessions})
    committees = {}
    if cmt_ids:
        f = " or ".join(f"Id eq {i}" for i in cmt_ids)
        for c in get("KNS_Committee", filter=f, select="Id,Name", top=100):
            committees[c["Id"]] = c["Name"]
    committee_sessions = []
    for s in sessions:
        items = get("KNS_CmtSessionItem",
            filter=f"CommitteeSessionID eq {s['Id']}", orderby="Ordinal", top=20)
        bcast = get("KNS_BroadcastCommitteSession",
            filter=f"Id eq {s['Id']}", top=1)
        committee_sessions.append({
            "committee": committees.get(s["CommitteeID"], "ועדה"),
            "start": s["StartDate"], "finish": s.get("FinishDate"),
            "location": s.get("Location"), "status": s.get("StatusDesc"),
            "items": [{"name": i["Name"]} for i in items],
            "broadcast_url": (bcast[0].get("BroadcastUrl") if bcast else None),
        })

    # recent (incl. today/live) + upcoming plenum sessions
    recent = get("KNS_PlenumSession", orderby="StartDate desc", top=4)
    upcoming = get("KNS_PlenumSession",
        filter=f"StartDate gt {day(tomorrow)}", orderby="StartDate", top=3)
    seen, plenum = set(), []
    for p in upcoming + recent:
        if p["Id"] not in seen:
            seen.add(p["Id"]); plenum.append(p)
    plenum.sort(key=lambda p: p["StartDate"], reverse=True)
    plenum_out = []
    for p in plenum:
        items = get("KNS_PlmSessionItem",
            filter=f"PlenumSessionID eq {p['Id']}", orderby="Ordinal", top=30)
        svotes = get("KNS_PlenumVote",
            filter=f"SessionID eq {p['Id']}", orderby="VoteDateTime", top=50)
        plenum_out.append({
            "id": p["Id"], "name": p["Name"], "start": p["StartDate"],
            "finish": p.get("FinishDate"),
            "items": [{"name": i["Name"], "type": i.get("ItemTypeDesc")}
                      for i in items],
            "votes": [{"title": v["VoteTitle"], "at": v["VoteDateTime"]}
                      for v in svotes],
        })

    votes = get("KNS_PlenumVote", orderby="VoteDateTime desc", top=5)
    votes_out = []
    for v in votes:
        res = get("KNS_PlenumVoteResult",
                  filter=f"VoteID eq {v['Id']}", top=200)
        counts = {}
        for r in res:
            counts[r["ResultDesc"]] = counts.get(r["ResultDesc"], 0) + 1
        votes_out.append({
            "title": v["VoteTitle"], "at": v["VoteDateTime"],
            "counts": counts,
            "voters": [{"name": f"{r['FirstName']} {r['LastName']}",
                        "result": r["ResultDesc"]} for r in res],
        })

    data = {"updated_at": now.isoformat(), "date": today,
            "committee_sessions": committee_sessions,
            "plenum": plenum_out, "votes": votes_out}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1),
                   encoding="utf-8")
    print(f"KNESSET OK {len(committee_sessions)} committee sessions, "
          f"{len(plenum_out)} plenum, {len(votes_out)} votes -> {OUT}")

if __name__ == "__main__":
    main()
