#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Naver blog justverify_iso: replace phone 02-555-0914 with 010-3293-5171 신한기 선임심사원.
Runs on the Mac mini with the logged-in Chrome profile (same as navlib).

Usage: python3 update_phone_blog.py [count]
Processes up to `count` (default 4) unprocessed logNos, saves progress to phone_update_log.json.
"""
import json
import os
import re
import sys
import time

from playwright.sync_api import sync_playwright

import navlib as N

LOGNOS = [
    "224527789891", "224527417344", "224526862524", "224526428972",
    "224525991549", "224525439831", "224524952618", "224517424332",
    "224516972953", "224516895131", "224511561782", "224511140799",
    "224507643530", "224507206781", "224501594344", "224501107294",
    "224500716101", "224500096528", "224499598011", "224499228538",
    "224498615054", "224498104900", "224497705774", "224497168719",
    "224496824990", "224496444115",
]
OLD = "02-555-0914"
NEW = "010-3293-5171 신한기 선임심사원"
HERE = os.path.dirname(os.path.abspath(__file__))
LOG_PATH = os.path.join(HERE, "phone_update_log.json")

FIND_JS = """
(args) => {
  const ps=[...document.querySelectorAll('.se-text-paragraph')];
  const p=ps.find(e=>(e.innerText||'').includes(args.old));
  if(!p) return null;
  p.scrollIntoView({block:'center'});
  const rr=p.getBoundingClientRect();
  return {x:Math.round(rr.x),y:Math.round(rr.y),w:Math.round(rr.width),h:Math.round(rr.height),
          text:(p.innerText||'').slice(-150)};
}
"""

SELECT_JS = """
(args) => {
  const ps=[...document.querySelectorAll('.se-text-paragraph')];
  const p=ps.find(e=>(e.innerText||'').includes(args.old));
  if(!p) return {ok:false, why:'paragraph_not_found'};
  const ed=p.closest('[contenteditable="true"]')||p;
  ed.focus();
  const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);
  let n;
  while((n=w.nextNode())){
    const v=n.nodeValue||'';
    const i=v.indexOf(args.old);
    if(i>=0){
      const r=document.createRange();
      r.setStart(n,i); r.setEnd(n,i+args.old.length);
      const s=window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      return {ok:true, before:v, seltext:s.toString()};
    }
  }
  return {ok:false, why:'textnode_not_found'};
}
"""

CHECK_JS = """
(args) => {
  const ps=[...document.querySelectorAll('.se-text-paragraph')];
  const p=ps.find(e=>(e.innerText||'').includes(args.neww) || (e.innerText||'').includes(args.old));
  if(!p) return {found:false};
  const t=p.innerText||'';
  return {found:true, hasNew:t.includes(args.neww), hasOld:t.includes(args.old), tail:t.slice(-150)};
}
"""


def load_log():
    if os.path.exists(LOG_PATH):
        try:
            return json.load(open(LOG_PATH, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_log(d):
    tmp = LOG_PATH + ".tmp"
    json.dump(d, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, LOG_PATH)


def verify_post(ctx, logno):
    """Open the published post in a fresh page and check the text in any frame."""
    page = ctx.new_page()
    try:
        page.set_default_timeout(20000)
        page.goto("https://blog.naver.com/justverify_iso/" + logno, wait_until="domcontentloaded", timeout=45000)
        page.wait_for_timeout(2500)
        for fr in page.frames:
            try:
                txt = fr.locator("body").inner_text(timeout=2000)
            except Exception:
                continue
            if NEW in txt:
                return {"new": True, "old": (OLD in txt)}
            if OLD in txt:
                return {"new": False, "old": True}
        # fallback: check document text
        try:
            txt = page.content()
            return {"new": (NEW in txt), "old": (OLD in txt)}
        except Exception:
            return {"new": False, "old": False, "why": "verify_no_text"}
    except Exception as e:
        return {"new": False, "old": False, "why": str(e)[:120]}
    finally:
        try:
            page.close()
        except Exception:
            pass


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    log = load_log()
    todo = [l for l in LOGNOS if log.get(l, {}).get("status") not in ("updated", "skip_no_phone")]
    batch = todo[:count]
    print("TODO", len(todo), "BATCH", batch, flush=True)
    if not batch:
        print("ALL_DONE", flush=True)
        return 0

    with sync_playwright() as pw:
        ctx = N.launch(pw, headless=False)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.set_default_timeout(25000)
        try:
            for l in batch:
                rec = {"at": time.strftime("%Y-%m-%d %H:%M:%S")}
                try:
                    page.goto(N.EDIT_URL.format(b="justverify_iso", l=l), wait_until="domcontentloaded", timeout=60000)
                    page.wait_for_timeout(3000)
                    if N.is_login(page):
                        rec.update(status="fail", why="not_logged_in")
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        break
                    scope = N.wait_editor(page, 45)
                    if scope is None:
                        rec.update(status="fail", why="no_editor", url=page.url[:120])
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        continue
                    body = N.editor_text(scope)
                    rec["old_count"] = body.count(OLD)
                    rec["new_before"] = body.count(NEW)
                    if OLD not in body:
                        if NEW in body:
                            rec.update(status="updated", note="already_new")
                        else:
                            rec.update(status="skip_no_phone")
                        log[l] = rec; save_log(log); print("OK", l, rec, flush=True)
                        continue
                    info = scope.evaluate(FIND_JS, {"old": OLD})
                    rec["para"] = info
                    if not info:
                        rec.update(status="fail", why="para_not_found")
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        continue
                    sel = scope.evaluate(SELECT_JS, {"old": OLD})
                    rec["select"] = sel
                    if not sel or not sel.get("ok"):
                        rec.update(status="fail", why="select_failed")
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        continue
                    page.keyboard.insert_text(NEW)
                    page.wait_for_timeout(600)
                    chk = scope.evaluate(CHECK_JS, {"old": OLD, "neww": NEW})
                    rec["check"] = chk
                    if not (chk and chk.get("found") and chk.get("hasNew")):
                        rec.update(status="fail", why="replace_failed")
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        continue

                    # Save (수정 -> confirm)
                    clicked = False
                    for name in (r"^수정$", r"^발행$", r"발행하기", r"^저장$"):
                        try:
                            b = scope.get_by_role("button", name=re.compile(name))
                            if b.count():
                                for i in range(min(b.count(), 3)):
                                    if b.nth(i).is_visible():
                                        b.nth(i).click(timeout=5000)
                                        clicked = True
                                        rec["save_button"] = name
                                        break
                        except Exception:
                            continue
                        if clicked:
                            break
                    if not clicked:
                        rec.update(status="fail", why="save_button_not_found")
                        log[l] = rec; save_log(log); print("FAIL", l, rec, flush=True)
                        continue
                    page.wait_for_timeout(2600)
                    confirmed = False
                    for label, sc in (("page", page), ("frame", scope)):
                        for selq in ("button[class*='confirm_btn']", "button[class*='publish_confirm']"):
                            if confirmed:
                                break
                            try:
                                b = sc.locator(selq)
                                for i in range(b.count()):
                                    el = b.nth(i)
                                    if el.is_visible():
                                        el.click(timeout=6000)
                                        confirmed = True
                                        rec["confirm"] = label + ":" + selq
                                        break
                            except Exception:
                                continue
                        if confirmed:
                            break
                    page.wait_for_timeout(4000)
                    rec["after_save_url"] = page.url[:150]
                    v = verify_post(ctx, l)
                    rec["verify"] = v
                    if v.get("new") and not v.get("old"):
                        rec["status"] = "updated"
                    else:
                        rec["status"] = "fail"
                        rec["why"] = "verify_failed"
                    log[l] = rec; save_log(log)
                    print(("OK " if rec["status"] == "updated" else "FAIL ") + l + " " + json.dumps(rec, ensure_ascii=False)[:400], flush=True)
                except Exception as e:
                    rec.update(status="fail", why=str(e)[:160])
                    log[l] = rec; save_log(log)
                    print("EXC", l, rec, flush=True)
        finally:
            try:
                ctx.close()
            except Exception:
                pass
    print("DONE_THIS_BATCH", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
