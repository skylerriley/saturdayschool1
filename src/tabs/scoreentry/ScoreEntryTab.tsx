import { useState, useRef, useEffect, useCallback } from "react";
import { ScoreSymbol, ToggleGroup, GlassPicker } from "../../components/common";
import { golferName, teeBoxesForCourse, scrollMainTop, eventPickerLabel } from "../../lib/formatters";
import { calcPlayingHandicap, calcHoleNetScore, calcStablefordPoints, calcHoleScores } from "../../lib/golfMath";
import { calcNinesHolePoints, calcSixes } from "../../lib/sideGames";
import { supabase, SUPABASE_URL, SUPABASE_KEY, reportWriteError, pendingWriteCount as outboxPendingCount, subscribeOutbox } from "../../lib/supabaseClient";
import { rebuildBeatHistory } from "../../lib/rebuildBeatHistory";

const emptyScorer=()=>({golferId:"",courseId:"",totalPts:"",grossScores:Array(18).fill(""),submitted:false,started:false,summaryId:null as number|null});

export function ScoreEntryTab({golfers,courses,events,signups,setSignups,leaderboard,setLeaderboard,setLeaderboardLocal,holeScores,setHoleScores,setEvents,dbUpsertHoleScore,dbDeleteHoleScore,scoreMode,setScoreMode,scoreEventId,setScoreEventId,scorers,setScorers,showSuccess,showScoreMsg,scoreMsg,memberGolferId}:any){
  // State is lifted to App so it survives tab navigation
  const mode=scoreMode;
  const setMode=setScoreMode;
  const selEventId=scoreEventId;

  // Rebuild the recap anti-repeat state (story_beats_history) after an event
  // is finalized. Beats are computed on read but NEVER written on read, so a
  // newly-completed event needs its rows authored here -- otherwise the first
  // viewer composes against an empty window and the anti-repeat never
  // engages. Chronological + seeded + idempotent, so replaying the whole
  // chain is always safe and always correct. Silent on failure; an admin can
  // re-run it from Admin > Events.
  const runBeatHistoryRebuild=async(eventsAfterFinalize:any[])=>{
    try{
      let existingRows:any[]=[];
      try{ existingRows=await supabase.from("story_beats_history").select("*",""); }catch(_:any){}
      await rebuildBeatHistory({
        events:eventsAfterFinalize, courses, signups, golfers, leaderboard, holeScores, golferName,
        existingRows,
        deleteAll:async()=>{
          const ids=[...new Set(existingRows.map((r:any)=>r.event_id))];
          for(const id of ids) await supabase.from("story_beats_history").delete({event_id:id});
        },
        insertRows:async(rows:any[])=>{ await supabase.from("story_beats_history").insert(rows); },
      });
      try{
        Object.keys(sessionStorage).filter((k)=>k.startsWith("hl_beats_")).forEach((k)=>sessionStorage.removeItem(k));
      }catch(_:any){}
    }catch(_:any){/* non-blocking: admin can rebuild from Admin > Events */}
  };
  const setSelEventId=setScoreEventId;
  // scorers/setScorers are passed directly from App

  // Track in-flight leaderboard inserts per "eid:gid" key.
  // Prevents duplicate INSERT when user types quickly on first hole.
  const pendingLbInsert=useRef<Record<string,Array<(id:number)=>void>>>({});

  // ── Offline writes ────────────────────────────────────────────
  // All queueing lives in the REST wrapper's IndexedDB outbox now
  // (lib/supabaseClient.ts + lib/writeOutbox.ts): network-failed upserts,
  // deletes, and PATCHes are persisted and replayed automatically — they
  // survive the PWA being closed mid-round. These helpers are now thin
  // pass-throughs kept for their call-site names.
  const queueHoleWrite=useCallback((row:any)=>{
    dbUpsertHoleScore(row); // wrapper queues on network failure; server errors toast
  },[dbUpsertHoleScore]);

  // Clearing a hole must delete its row in the DB, not just skip the upsert.
  // The outbox reconciles a queued upsert vs delete for the same hole.
  const queueHoleClear=useCallback((summary_id:number,hole_number:number)=>{
    dbDeleteHoleScore(summary_id,hole_number);
  },[dbDeleteHoleScore]);

  // Leaderboard running-total write. The outbox dedupes PATCHes to the same
  // row, so offline only the latest total is kept and replayed.
  const queueLbTotalWrite=useCallback((summary_id:number,body:any)=>{
    if(!(summary_id>0))return; // negative = preview-mode dummy row, never persist
    supabase.from("event_leaderboard").update(body,{summary_id}).catch(reportWriteError("Score total save"));
  },[]);

  // Connection status indicator shown during score entry (reads the shared outbox)
  const [isOnline,setIsOnline]=useState(()=>navigator.onLine);
  const [queuedCount,setQueuedCount]=useState(0);
  useEffect(()=>{
    const refresh=()=>{outboxPendingCount().then(setQueuedCount);};
    refresh();
    const unsub=subscribeOutbox(refresh);
    const up=()=>setIsOnline(true);
    const down=()=>setIsOnline(false);
    window.addEventListener("online",up);
    window.addEventListener("offline",down);
    return()=>{unsub();window.removeEventListener("online",up);window.removeEventListener("offline",down);};
  },[]);


  const activeEvents=events.filter((e:any)=>e.status==="Pairings Set"||e.status==="In-Progress");
  const selEvent=events.find((e:any)=>e.event_id===parseInt(selEventId));
  const availableTees=selEvent?courses.filter((c:any)=>c.course_name===selEvent.course_name):[];

  // ── Group / tee-time selection ────────────────────────────────
  const [selectedGroup,setSelectedGroup]=useState("");

  // On initial load, if scorers were already restored (e.g. from the
  // app-level auto-restore effect on refresh) before this component had a
  // chance to set selectedGroup, figure out which tee-time group those
  // golfers belong to so the "Select Your Group" picker shows it as
  // selected — otherwise it looks like the group selection was lost.
  const groupRestoreRef=useRef(false);
  useEffect(()=>{
    if(groupRestoreRef.current)return;
    if(!selEventId||mode!=="hole")return;
    const activeScorerGolferIds=scorers.filter((s:any)=>s.golferId&&s.started).map((s:any)=>parseInt(s.golferId));
    if(!activeScorerGolferIds.length)return;
    groupRestoreRef.current=true;
    const eid=parseInt(selEventId);
    const matchSignup=signups.find((s:any)=>s.event_id===eid&&activeScorerGolferIds.includes(s.golfer_id)&&s.assigned_tee_time);
    if(matchSignup)setSelectedGroup(matchSignup.assigned_tee_time);
    else{
      // No matching group found — reset scorers so user must pick a group first
      setScorers([emptyScorer()]);
    }
  },[selEventId,mode,scorers,signups]);


  // ── Slide-to-submit state ────────────────────────────────────
  const [slideSubmitX,setSlideSubmitX]=useState(0);
  const [slideFinalizeX,setSlideFinalizeX]=useState(0);
  const slideSubmitRef=useRef<HTMLDivElement|null>(null);
  const slideFinalizeRef=useRef<HTMLDivElement|null>(null);
  const slidingSubmit=useRef(false);
  const slidingFinalize=useRef(false);
  // Pointer-down origin for each slider. The slide only engages once the drag
  // proves horizontal-dominant; a vertical drag is a scroll attempt and is
  // handed to the browser (touchAction:pan-y on the tracks).
  const slideStartSubmit=useRef<{x:number,y:number}|null>(null);
  const slideStartFinalize=useRef<{x:number,y:number}|null>(null);
  // Threshold is a fraction of the measured track — absolute pixel values made
  // the finalize slider physically unreachable on small phones (an iPhone
  // SE-class track maxes out around 319px of travel vs the old 320px value).
  const slideThresholdFor=(ref:{current:HTMLDivElement|null})=>{
    const w=ref.current?.getBoundingClientRect().width;
    return w?Math.max(80,(w-60)*0.85):240;
  };
  const [showFinalizeConfirm,setShowFinalizeConfirm]=useState(false);

  // ── Score entry modal (hole-by-hole "+" tap) ────────────────────
  const [scoreModal,setScoreModal]=useState<{scorerIdx:number,holeIdx:number}|null>(null);
  // ── Which golfer setup cards are expanded (once scoring started, default collapsed) ──
  const [expandedScorers,setExpandedScorers]=useState<Record<number,boolean>>({});
  // ── Collapse event/group/player-row section ──
  const [setupCollapsed,setSetupCollapsed]=useState(false);

  // ── Sticky score-sheet header mask (same pattern as the .tab-sub pill row) ──
  // A sentinel sits just above the table; when it scrolls out of view the header
  // is pinned, and .score-grid.stuck paints a mask above it so rows scrolling
  // past don't peek through the strip between the header and the viewport top.
  // Callback ref (not useRef+useEffect) so the observer re-attaches when the
  // sentinel remounts on card/nines/sixes view switches.
  const [sheetStuck,setSheetStuck]=useState(false);
  const sheetObsRef=useRef<IntersectionObserver|null>(null);
  const sheetSentinelRef=useCallback((node:HTMLDivElement|null)=>{
    sheetObsRef.current?.disconnect();
    sheetObsRef.current=null;
    if(!node)return;
    const obs=new IntersectionObserver(([entry])=>setSheetStuck(!entry.isIntersecting),{threshold:0});
    obs.observe(node);
    sheetObsRef.current=obs;
  },[]);

  // ── Side-game lens on the Score Sheet (Nines for 3-balls, Sixes for 4-balls) ──
  // Pure comparison views against the physical card — local state only, never saved.
  const [sideGameView,setSideGameView]=useState("card"); // "card" | "nines" | "sixes"
  // Player 0's partner index (1-3) for each 6-hole stretch; default = standard rotation
  const [sixesPartners,setSixesPartners]=useState([1,2,3]);


  // Build groups from signups: one group per tee time, golfers attending Yes.
  // Golfers attending "Yes" but without an assigned tee time (e.g. pairings
  // were only generated for some groups so far) still need to be selectable
  // for scoring -- bucket them under "Unassigned" so they show as an option.
  const eventSignupsForGroup=selEvent
    ?signups.filter((s:any)=>s.event_id===selEvent.event_id&&s.attending==="Yes")
    :[];
  const groupedByTee:{[tee:string]:any[]}={};
  eventSignupsForGroup.forEach((s:any)=>{
    // Normalize to HH:MM -- Postgres time columns often come back as
    // "08:00:00" while selEvent.tee_times are stored as "08:00", which
    // would otherwise create duplicate tiles (one with golfers, one without).
    const tee=s.assigned_tee_time?String(s.assigned_tee_time).slice(0,5):"Unassigned";
    if(!groupedByTee[tee])groupedByTee[tee]=[];
    groupedByTee[tee].push(s);
  });
  const sortedTeeTimes=Array.from(new Set([
    ...Object.keys(groupedByTee).filter(t=>t!=="Unassigned"),
    ...(selEvent?.tee_times||[]).map((t:string)=>t.slice(0,5))
  ])).sort().concat(groupedByTee["Unassigned"]?["Unassigned"]:[]);
  const hasGroups=sortedTeeTimes.length>0;

  // Check skins eligibility warning for this event
  const eventEntries=leaderboard.filter((r:any)=>r.event_id===selEvent?.event_id);
  const hasMixedEntry=eventEntries.length>0&&eventEntries.some((r:any)=>r.entry_type==="Total Only");

  const addScorer=()=>{if(scorers.length<4)setScorers(p=>[...p,emptyScorer()]);};
  const removeScorer=(idx:number)=>setScorers(p=>p.filter((_,i)=>i!==idx));

  // Fully deletes a player's hole-by-hole entry for this event — removes
  // their leaderboard row and any hole_scores from the DB (no-show or
  // mis-entered player). This is destructive, unlike removeScorer which
  // just removes the local card.
  const deleteScorerEntry=async(idx:number)=>{
    const scorer=scorers[idx];
    if(!scorer)return;
    const g=golfers.find((x:any)=>x.golfer_id===parseInt(scorer.golferId));
    const name=g?`${g.first_name} ${g.last_name}`:`Golfer ${idx+1}`;
    if(!window.confirm(`Delete ${name}'s scores for this event? This cannot be undone.`))return;
    const realSid=scorer.summaryId;
    if(realSid&&realSid>0&&realSid<1e12){
      // Remove hole scores + leaderboard row from DB (skip negative preview ids)
      try{await supabase.from("hole_scores").delete({summary_id:realSid});}catch{}
      try{await supabase.from("event_leaderboard").delete({summary_id:realSid});}catch{}
      setHoleScores((hs:any)=>hs.filter((h:any)=>h.summary_id!==realSid));
      setLeaderboard((p:any)=>p.filter((r:any)=>r.summary_id!==realSid));
    }
    // Remove the card entirely (or reset to empty if it's the only one)
    setScorers((p:any)=>p.length>1?p.filter((_:any,i:number)=>i!==idx):[emptyScorer()]);
    setExpandedScorers((p:any)=>{const n={...p};delete n[idx];return n;});
    showSuccess(`${name}'s entry deleted`);
  };

  // Creates the leaderboard row in DB immediately so every subsequent hole
  // write has a real summary_id — no async race conditions.
  const startScoring=async(idx:number)=>{
    const scorer=scorers[idx];
    if(!scorer.golferId||!scorer.courseId||!selEventId)return;
    const gid=parseInt(scorer.golferId);
    const eid=parseInt(selEventId);
    const course=courses.find((c:any)=>c.course_id===parseInt(scorer.courseId));
    const g=golfers.find((x:any)=>x.golfer_id===gid);
    if(!g||!course)return;
    const phcp=calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par);

    // Check if a row already exists (resume case)
    const existing=leaderboard.find((r:any)=>r.event_id===eid&&r.golfer_id===gid);
    if(existing&&existing.summary_id<1e12){
      // Already have a real row — restore hole scores and mark started
      const hs=holeScores.filter((h:any)=>h.summary_id===existing.summary_id).sort((a:any,b:any)=>a.hole_number-b.hole_number);
      const gross=Array(18).fill("");
      hs.forEach((h:any)=>{gross[h.hole_number-1]=String(h.gross_score);});
      setScorers(p=>p.map((s,i)=>i===idx?{...s,grossScores:gross,started:true,summaryId:existing.summary_id}:s));
      setExpandedScorers(p=>({...p,[idx]:false}));
      // Make sure the signup row has the tee box recorded so a future
      // refresh can restore courseId without falling back to a default.
      setSignups((su:any)=>{
        const su2=su.map((s:any)=>s.event_id===eid&&s.golfer_id===gid?{...s,tee_box_course_id:parseInt(scorer.courseId),playing_handicap:phcp}:s);
        const mySu=su2.find((s:any)=>s.event_id===eid&&s.golfer_id===gid);
        if(mySu?.signup_id&&mySu.signup_id<1e12)
          supabase.from("event_signups").update({tee_box_course_id:parseInt(scorer.courseId),playing_handicap:phcp},{signup_id:mySu.signup_id}).catch(reportWriteError("Tee box save"));
        return su2;
      });
      // Flip event to In-Progress if needed
      setEvents((evs:any)=>evs.map((ev:any)=>ev.event_id===eid&&ev.status==="Pairings Set"?{...ev,status:"In-Progress"}:ev));
      return;
    }

    // INSERT a 0-point placeholder row to get the real summary_id before any holes
    const placeholder:any={
      event_id:eid, golfer_id:gid,
      season:selEvent?.season||new Date().getFullYear(),
      entry_type:"Hole-by-Hole", total_stableford_points:0,
      buy_in_paid:true, skins_paid:true, charity_paid:true,
      weekly_payout_won:0, skins_payout_won:0
    };
    try{
      const rows=await supabase.from("event_leaderboard").insert(placeholder);
      if(!rows||!rows[0])throw new Error("No row returned");
      const realId:number=rows[0].summary_id;
      // Patch local leaderboard state with the real row
      setLeaderboard((p:any)=>[...p.filter((r:any)=>!(r.event_id===eid&&r.golfer_id===gid)),{...placeholder,summary_id:realId}]);
      // Mark scorer as started with the real summary_id
      setScorers(p=>p.map((s,i)=>i===idx?{...s,started:true,summaryId:realId}:s));
      setExpandedScorers(p=>({...p,[idx]:false}));
      // Write tee box to signup so restore works
      setSignups((su:any)=>{
        const su2=su.map((s:any)=>s.event_id===eid&&s.golfer_id===gid?{...s,tee_box_course_id:parseInt(scorer.courseId),playing_handicap:phcp}:s);
        const mySu=su2.find((s:any)=>s.event_id===eid&&s.golfer_id===gid);
        if(mySu?.signup_id&&mySu.signup_id<1e12)
          supabase.from("event_signups").update({tee_box_course_id:parseInt(scorer.courseId),playing_handicap:phcp},{signup_id:mySu.signup_id}).catch(reportWriteError("Tee box save"));
        return su2;
      });
      // Flip event to In-Progress
      setEvents((evs:any)=>evs.map((ev:any)=>ev.event_id===eid&&ev.status==="Pairings Set"?{...ev,status:"In-Progress"}:ev));
    }catch(e:any){
      showSuccess("Error starting scoring: "+(e?.message||"unknown"));
    }
  };

  const updateScorer=(idx:number,field:string,val:any)=>{
    setScorers(p=>{
      // When changing golfer, reset started/summaryId so a fresh startScoring runs
      const base=p.map((s,i)=>i===idx
        ?(field==="golferId"?{...s,[field]:val,started:false,summaryId:null,grossScores:Array(18).fill("")}:{...s,[field]:val})
        :s
      );

      // When a golfer is selected in H-H mode, restore their data if they have
      // existing hole scores. Only set started:true if they have ≥1 hole score
      // (otherwise leave started:false so Start Scoring button still appears).
      if(field==="golferId"&&val&&mode==="hole"&&selEventId){
        const eid=parseInt(selEventId);
        const gid=parseInt(val);
        const existing=leaderboard.find((r:any)=>r.event_id===eid&&r.golfer_id===gid&&r.entry_type==="Hole-by-Hole");
        if(existing&&existing.summary_id<1e12){
          const signup=signups.find((s:any)=>s.event_id===eid&&s.golfer_id===gid&&s.tee_box_course_id);
          let courseId=signup?.tee_box_course_id?String(signup.tee_box_course_id):"";
          if(!courseId&&availableTees.length)courseId=String(availableTees[0].course_id);
          const hs=holeScores.filter((h:any)=>h.summary_id===existing.summary_id).sort((a:any,b:any)=>a.hole_number-b.hole_number);
          const gross=Array(18).fill("");
          hs.forEach((h:any)=>{gross[h.hole_number-1]=String(h.gross_score);});
          // Only auto-start if they have actual hole scores; otherwise let
          // the user press Start Scoring so startScoring() can handle it cleanly
          const hasHoles=hs.length>0;
          return base.map((s,i)=>i===idx
            ?{...s,golferId:val,courseId,grossScores:gross,started:hasHoles,summaryId:hasHoles?existing.summary_id:null}
            :s
          );
        }
      }
      return base;
    });

    // Persist tee box selection to the signup row immediately — don't wait
    // for a hole score to be entered, otherwise it's only saved lazily via
    // updateGross's doSignupWrite and gets lost if the user picks a tee box
    // then refreshes before scoring anything.
    if(field==="courseId"&&val&&mode==="hole"&&selEventId){
      const scorer=scorers[idx];
      if(scorer?.golferId){
        const eid=parseInt(selEventId);
        const gid=parseInt(scorer.golferId);
        const course=courses.find((c:any)=>c.course_id===parseInt(val));
        const g=golfers.find((x:any)=>x.golfer_id===gid);
        const phcp=g&&course?calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par):null;
        setSignups((su:any)=>{
          const su2=su.map((s:any)=>s.event_id===eid&&s.golfer_id===gid?{...s,tee_box_course_id:parseInt(val),playing_handicap:phcp}:s);
          const mySu=su2.find((s:any)=>s.event_id===eid&&s.golfer_id===gid);
          if(mySu?.signup_id&&mySu.signup_id<1e12)
            supabase.from("event_signups").update({tee_box_course_id:parseInt(val),playing_handicap:phcp},{signup_id:mySu.signup_id}).catch(reportWriteError("Tee box save"));
          return su2;
        });
      }
    }
  };
  const updateGross=(idx:number,hole:number,val:string)=>{
    // -- Step 1: update React state immediately so UI is responsive --
    const currentScorer=scorers[idx];
    if(!currentScorer)return;
    const newGross=[...currentScorer.grossScores]; newGross[hole]=val;
    const updatedScorer={...currentScorer,grossScores:newGross};
    setScorers(scorers.map((s,i)=>i===idx?updatedScorer:s));

    if(!updatedScorer.golferId||!updatedScorer.courseId)return;
    const gid=parseInt(updatedScorer.golferId);
    const eid=parseInt(selEventId);
    if(!eid)return;
    const course=courses.find((c:any)=>c.course_id===parseInt(updatedScorer.courseId));
    const g=golfers.find((x:any)=>x.golfer_id===gid);
    if(!g||!course)return;

    const phcp=calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par);
    const grossVal=parseInt(val);

    // Compute running total from the updated gross array
    const holeCalcs=calcHoleScores(newGross,phcp,course);
    const runningPts=holeCalcs.reduce((s:number,h:any)=>s+(h.points??0),0);

    // -- Step 2: update holeScores state for LIVE scorecard --
    // Use real summary_id if the leaderboard row exists in DB, otherwise use a
    // stable temp id keyed by eid+gid so local state is always populated immediately.
    const existing=leaderboard.find((r:any)=>r.event_id===eid&&r.golfer_id===gid);
    const tempSid:number=existing?.summary_id||(Date.now()+gid);
    // Always update local holeScores state immediately so the LIVE tab reflects each
    // keystroke regardless of whether the DB leaderboard row exists yet.
    if(val&&!isNaN(grossVal)&&grossVal>=2){
      const net=calcHoleNetScore(grossVal,phcp,course.hole_stroke_indices[hole]);
      const pts=calcStablefordPoints(net,course.hole_pars[hole]);
      const holeRow={score_id:tempSid*100+hole,summary_id:tempSid,hole_number:hole+1,gross_score:grossVal,net_score:net,stableford_points:pts};
      setHoleScores((hs:any)=>[...hs.filter((h:any)=>!(h.summary_id===tempSid&&h.hole_number===hole+1)),holeRow]);
      // If we already have a real DB row, write via the queue (handles offline).
      if(existing?.summary_id&&existing.summary_id<1e12){
        queueHoleWrite({...holeRow,summary_id:existing.summary_id,score_id:existing.summary_id*100+hole});
      }
    } else if(!val){
      setHoleScores((hs:any)=>hs.filter((h:any)=>!(h.summary_id===tempSid&&h.hole_number===hole+1)));
      // If we already have a real DB row, delete the hole -- upsert is never called
      // with an empty value, so nothing else will clear it from the DB.
      if(existing?.summary_id&&existing.summary_id<1e12){
        queueHoleClear(existing.summary_id,hole+1);
      }
    }

    // -- Step 3: update leaderboard running total state --
    const liveEntry:any={
      summary_id:tempSid,event_id:eid,golfer_id:gid,
      season:selEvent?.season||new Date().getFullYear(),
      entry_type:"Hole-by-Hole",total_stableford_points:runningPts,
      buy_in_paid:true,skins_paid:true,charity_paid:true,
      weekly_payout_won:0,skins_payout_won:0
    };
    // Local-only state update: the DB write goes through queueLbTotalWrite below.
    // Using the DB-wrapped setter here fired dbUpsertLeaderboard per keystroke,
    // which offline rolled the whole leaderboard back to a stale snapshot and
    // spammed an error toast per hole entered.
    setLeaderboardLocal((prev:any)=>[
      ...prev.filter((r:any)=>!(r.event_id===eid&&r.golfer_id===gid)),
      liveEntry
    ]);

    // -- Step 4: flip event to In-Progress --
    setEvents((evs:any)=>evs.map((ev:any)=>
      ev.event_id===eid&&ev.status==="Pairings Set"?{...ev,status:"In-Progress"}:ev
    ));

    // -- Step 5: DB writes -- correct sequence --
    const doHoleWrite=(realSid:number)=>{
      if(!val||isNaN(grossVal))return;
      const net=calcHoleNetScore(grossVal,phcp,course.hole_stroke_indices[hole]);
      const pts=calcStablefordPoints(net,course.hole_pars[hole]);
      const payload={summary_id:realSid,hole_number:hole+1,gross_score:grossVal,net_score:net,stableford_points:pts};
      const holeRow={score_id:realSid*100+hole,...payload};
      // Update local state immediately
      setHoleScores((hs:any)=>[...hs.filter((h:any)=>!(h.summary_id===realSid&&h.hole_number===hole+1)),holeRow]);
      // Write via queue — handles offline gracefully
      queueHoleWrite(payload);
    };

    const doSignupWrite=(realSid:number)=>{
      // Persist tee box + playing HCP on the signup row so auto-restore works
      setSignups((su:any)=>{
        const su2=su.map((s:any)=>
          s.event_id===eid&&s.golfer_id===gid
            ?{...s,tee_box_course_id:parseInt(updatedScorer.courseId),playing_handicap:phcp}
            :s
        );
        const mySu=su2.find((s:any)=>s.event_id===eid&&s.golfer_id===gid);
        if(mySu&&mySu.signup_id&&mySu.signup_id<1e12){
          supabase.from("event_signups").update(
            {tee_box_course_id:parseInt(updatedScorer.courseId),playing_handicap:phcp},
            {signup_id:mySu.signup_id}
          ).catch(reportWriteError("Tee box save"));
        }
        return su2;
      });
    };

    // startScoring() guarantees a real summary_id exists before any hole is entered.
    // So we always take the direct-write path — no inserts, no queuing, no races.
    if(!existing||existing.summary_id>=1e12){
      // Safety fallback: scorer started before DB row was ready — skip write,
      // the hole will be written when state catches up on next keystroke.
      return;
    }
    const realSid=existing.summary_id;
    // Strip summary_id and created_at from body — summary_id goes only
    // in the WHERE clause. Sending PK in PATCH body causes a 400.
    const {summary_id:_sid,created_at:_ca,...lbRest}=liveEntry;
    queueLbTotalWrite(realSid,lbRest);
    doHoleWrite(realSid);
    doSignupWrite(realSid);
  };

  const handleSubmitAll=()=>{
    let count=0;
    scorers.forEach(scorer=>{
      if(!scorer.golferId||!scorer.courseId)return;
      const gid=parseInt(scorer.golferId);
      const eid=parseInt(selEventId);
      const course=courses.find((c:any)=>c.course_id===parseInt(scorer.courseId));
      const g=golfers.find((x:any)=>x.golfer_id===gid);
      if(!g||!course)return;
      const phcp=calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par);

      if(mode==="hole"){
        // Scores already written to DB hole-by-hole as user types.
        // Submit finalises the leaderboard total with the real summary_id.
        const realSid=scorer.summaryId;
        if(!realSid||realSid>=1e12)return; // startScoring not yet called
        const holeCalcs=calcHoleScores(scorer.grossScores,phcp,course);
        // Allow pts=0 (all pickup holes) — only skip if no holes entered at all
        const holesEntered=scorer.grossScores.some((v:string)=>!!v);
        if(!holesEntered)return;
        const pts=holeCalcs.reduce((s:number,h:any)=>s+(h.points??0),0);
        const existing=leaderboard.find((r:any)=>r.summary_id===realSid);
        const updatedEntry={
          ...(existing||{}),
          summary_id:realSid,event_id:eid,golfer_id:gid,
          season:selEvent?.season||new Date().getFullYear(),
          entry_type:"Hole-by-Hole",total_stableford_points:pts,
          buy_in_paid:true,skins_paid:true,charity_paid:true,
          weekly_payout_won:existing?.weekly_payout_won||0,
          skins_payout_won:existing?.skins_payout_won||0
        };
        setLeaderboardLocal((p:any)=>[...p.filter((r:any)=>r.summary_id!==realSid),updatedEntry]);
        const {summary_id:_sid2,created_at:_ca2,...lbRest2}=updatedEntry;
        queueLbTotalWrite(realSid,lbRest2);
        count++;
      }else{
        // Total-only mode
        const pts=parseInt(scorer.totalPts);
        if(!pts||pts<0)return;
        const newSummaryId=Date.now()+gid;
        const newEntry={summary_id:newSummaryId,event_id:eid,golfer_id:gid,season:selEvent?.season||2026,entry_type:"Total Only",total_stableford_points:pts,buy_in_paid:true,skins_paid:false,charity_paid:true,weekly_payout_won:0,skins_payout_won:0};
        const alreadyIn=leaderboard.some((r:any)=>r.event_id===eid&&r.golfer_id===gid);
        if(alreadyIn){setLeaderboard((p:any)=>p.map((r:any)=>r.event_id===eid&&r.golfer_id===gid?newEntry:r));}
        else{setLeaderboard((p:any)=>[...p,newEntry]);}
        count++;
      }
    });
    if(count>0){
      showSuccess(`${count} score${count>1?"s":""} submitted`);
      // Reset scorers so the next group can be entered
      setScorers([emptyScorer()]);
    }
  };

  // canSubmit: hole-by-hole requires started+at least one hole entered;
  // total-only requires a points value
  // canSubmit: hole-by-hole requires the 18th hole entered (round complete);
  // total-only requires a points value
  const readyToSubmitCount=scorers.filter(s=>{
    if(!s.golferId||!s.courseId)return false;
    if(mode==="total")return!!s.totalPts;
    // hole-by-hole: must have 18th hole entered (index 17)
    return!!s.summaryId&&s.summaryId<1e12&&!!s.grossScores[17];
  }).length;
  const canSubmit=readyToSubmitCount>0;

  return(
    <div>
      <div className="section-title">Score Entry</div>
      <div className="section-sub">Enter scores for today's round</div>

      <ToggleGroup
        options={[{value:"hole",label:"Hole by Hole"},{value:"total",label:"Total Only"}]}
        value={mode}
        onChange={setMode}
      />

      {/* ── Collapsible setup section: always in DOM, hidden via overflow ── */}
      <div style={{overflow:"hidden",transition:"height 0.25s ease",height:setupCollapsed?"0":"auto"}}>
      <div className="form-group">
            <label className="form-label">Event</label>
            <GlassPicker
              value={selEventId}
              onChange={(v)=>{setSelEventId(v);setScorers([emptyScorer()]);setSelectedGroup("");}}
              options={[
                {value:"",label:"Select event…"},
                ...activeEvents.map((ev:any)=>({value:String(ev.event_id),label:eventPickerLabel(ev)}))
              ]}
            />
          </div>

          {/* ── Group / tee-time picker (hole-by-hole mode only) ─────── */}
          {selEvent&&hasGroups&&(
            <div className="form-group">
              <label className="form-label">Select Group to Score</label>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(130px,1fr))",gap:8,marginBottom:4}}>
                {sortedTeeTimes.map(tee=>{
                  const members=groupedByTee[tee]||[];
                  const names=members.map((s:any)=>{const g=golfers.find((x:any)=>x.golfer_id===s.golfer_id);return g?g.first_name:"?";});
                  const startedCount=members.filter((s:any)=>{
                    const entry=leaderboard.find((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===s.golfer_id&&r.entry_type==="Hole-by-Hole"&&r.summary_id<1e12);
                    return entry&&holeScores.some((h:any)=>h.summary_id===entry.summary_id);
                  }).length;
                  const hasInProgress=startedCount>0;
                  const isSelected=selectedGroup===tee;
                  return(
                    <button
                      key={tee}
                      onClick={()=>{
                        if(isSelected){setSelectedGroup("");setScorers([emptyScorer()]);setExpandedScorers({});setScoreModal(null);return;}
                        setSelectedGroup(tee);
                        setExpandedScorers({});
                        setScoreModal(null);
                        // Pre-populate scorers from this group
                        const groupScorers=members.map((s:any)=>{
                          const eid=selEvent.event_id;
                          const gid=s.golfer_id;
                          let courseId=s.tee_box_course_id?String(s.tee_box_course_id):"";
                          if(!courseId&&availableTees.length)courseId=String(availableTees[0].course_id);
                          if(mode==="hole"){
                            const existing=leaderboard.find((r:any)=>r.event_id===eid&&r.golfer_id===gid&&r.entry_type==="Hole-by-Hole"&&r.summary_id<1e12);
                            if(existing){
                              const hs=holeScores.filter((h:any)=>h.summary_id===existing.summary_id).sort((a:any,b:any)=>a.hole_number-b.hole_number);
                              const gross=Array(18).fill("");
                              hs.forEach((h:any)=>{gross[h.hole_number-1]=String(h.gross_score);});
                              const hasHoles=hs.length>0;
                              return{golferId:String(gid),courseId,totalPts:"",grossScores:gross,submitted:false,started:hasHoles,summaryId:hasHoles?existing.summary_id:null};
                            }
                            return{...emptyScorer(),golferId:String(gid),courseId};
                          }else{
                            // Total Only mode -- prefill existing total points if already scored
                            const existing=leaderboard.find((r:any)=>r.event_id===eid&&r.golfer_id===gid&&r.entry_type==="Total Only");
                            return{...emptyScorer(),golferId:String(gid),courseId,totalPts:existing?String(existing.total_stableford_points):""};
                          }
                        });
                        setScorers(groupScorers.length?groupScorers:[emptyScorer()]);
                        if(hasInProgress){setSetupCollapsed(true);scrollMainTop();}
                      }}
                      style={{
                        padding:"10px 8px",borderRadius:"var(--radius-md)",border:`2px solid ${isSelected?"var(--green-600)":"var(--border)"}`,
                        background:isSelected?"var(--green-50)":"var(--surface)",cursor:"pointer",textAlign:"left",position:"relative"
                      }}
                    >
                      <div style={{fontWeight:700,fontSize:16,color:"var(--green-800)",marginBottom:3}}>{tee}</div>
                      <div style={{fontSize:11,color:"var(--text-secondary)",lineHeight:1.4}}>{names.length?names.join(", "):"No golfers assigned"}</div>
                      {hasInProgress
                        ?<div style={{marginTop:4,fontSize:10,fontWeight:700,color:"var(--gold-700)"}}>↩ In Progress · {startedCount}/{members.length} started</div>
                        :members.length>0
                          ?<div style={{marginTop:4,fontSize:10,fontWeight:700,color:"var(--text-muted)"}}>Not started yet</div>
                          :null
                      }
                    </button>
                  );
                })}
              </div>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:6}}>
                {selectedGroup&&<div style={{fontSize:12,display:"none",color:"var(--text-muted)"}}>Tap another group to switch, or tap "{selectedGroup}" again to deselect and enter manually.</div>}
                <button className="btn btn-sm btn-outline" onClick={()=>{setSelectedGroup("");setScorers([emptyScorer()]);setExpandedScorers({});setScoreModal(null);}}>+ Score a different group / start fresh</button>
              </div>
            </div>
          )}

          {/* Resume banner -- shown when a prior H×H session is restored from DB */}
          {selEventId&&mode==="hole"&&scorers.some((s:any)=>s.summaryId&&s.grossScores.some((v:string)=>!!v))&&(
            <div style={{display:"none",alignItems:"center",gap:10,padding:"10px 14px",background:"var(--green-50)",border:"1.5px solid var(--green-200)",borderRadius:"var(--radius-md)",marginBottom:12}}>
              <span style={{display:"none",fontSize:18}}>↩</span>
              <div>
                <div style={{display:"none",fontWeight:700,fontSize:14,color:"var(--green-800)"}}>Scoring Session restored{selectedGroup?` · Group ${selectedGroup}`:""}</div>
                <div style={{fontSize:12,display:"none",color:"var(--green-700)"}}>Scores from your last session have been reloaded. Continue entering from where you left off.</div>
              </div>
            </div>
          )}

          {selEvent&&hasMixedEntry&&mode==="total"&&(
            <div className="skins-warning"><span>⚠</span><span>This event already has hole-by-hole entries. Submitting total-only scores will prevent skins from being calculated.</span></div>
          )}

      {/* Add Another Golfer — above cards */}
      {selEvent&&scorers.length<4&&(
        <button className="btn btn-outline btn-full" style={{marginBottom:10}} onClick={addScorer}>+ Add Another Golfer ({scorers.length}/4)</button>
      )}

      {/* Scorer setup cards */}
      {selEvent&&scorers.map((scorer,idx)=>{
        const g=golfers.find((x:any)=>x.golfer_id===parseInt(scorer.golferId));
        const course=courses.find((c:any)=>c.course_id===parseInt(scorer.courseId));
        const phcp=g&&course?calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par):null;
        const holeCalcs=g&&course&&mode==="hole"?calcHoleScores(scorer.grossScores,phcp??0,course):[];
        const calcTotal=holeCalcs.reduce((s:number,h:any)=>s+(h.points??0),0);
        const alreadyIn=selEvent&&scorer.golferId?leaderboard.some((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===parseInt(scorer.golferId)):false;

        const existingLbEntry=selEvent&&scorer.golferId?leaderboard.find((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===parseInt(scorer.golferId)&&r.entry_type==="Hole-by-Hole"):null;
        const holesIn=scorer.grossScores.filter((v:string)=>!!v).length;
        const roundComplete=holesIn===18;
        const isResuming=mode==="hole"&&scorer.golferId&&scorer.grossScores.some((v:string)=>!!v)&&
          !!existingLbEntry&&!roundComplete;

        const isExpanded=!!expandedScorers[idx];

        // Collapsed mini row once scoring has started (hole-by-hole mode)
        if(mode==="hole"&&scorer.started&&!isExpanded){
          return(
            <div key={idx} className="scorer-row-mini" onClick={()=>setExpandedScorers(p=>({...p,[idx]:true}))}>
              <div>
                <div className="name">{g?`${g.first_name} ${g.last_name}`:`Golfer ${idx+1}`}</div>
                <div className="sub">{course?.tee_box_name||""} · HCP {phcp} · {holesIn}/18 holes · {calcTotal} pts</div>
              </div>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                {roundComplete&&<span style={{fontSize:11,fontWeight:700,background:"var(--green-100)",color:"var(--green-800)",border:"1px solid var(--green-300)",borderRadius:12,padding:"2px 9px",letterSpacing:"0.04em"}}>✓ 18/18</span>}
                <button className="btn btn-sm btn-danger" onClick={e=>{e.stopPropagation();deleteScorerEntry(idx);}}>Delete</button>
                <span className="chev">▾ Expand</span>
              </div>
            </div>
          );
        }

        return(
          <div key={idx} className={`scorer-card${scorer.golferId?" active-scorer":""}`}>
            <div className="scorer-header">
              <span className="scorer-num">Golfer {idx+1}</span>
              <div style={{display:"flex",gap:6,alignItems:"center"}}>
                {roundComplete&&<span style={{fontSize:11,fontWeight:700,background:"var(--green-100)",color:"var(--green-800)",border:"1px solid var(--green-300)",borderRadius:12,padding:"2px 9px",letterSpacing:"0.04em"}}>✓ Complete · 18/18</span>}
                {isResuming&&<span style={{fontSize:11,fontWeight:700,background:"var(--gold-100)",color:"var(--gold-800)",border:"1px solid var(--gold-300)",borderRadius:12,padding:"2px 9px",letterSpacing:"0.04em"}}>↩ Resuming · {holesIn}/18</span>}
                {mode==="hole"&&scorer.started&&<button className="btn btn-sm btn-outline" onClick={()=>setExpandedScorers(p=>({...p,[idx]:false}))}>▾ Minimize</button>}
                {mode==="hole"&&scorer.started&&<button className="btn btn-sm btn-danger" onClick={()=>deleteScorerEntry(idx)}>Delete</button>}
                {idx>0&&<button className="btn btn-sm btn-danger" onClick={()=>removeScorer(idx)}>Remove</button>}
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              <div className="form-group" style={{marginBottom:0}}>
                <label className="form-label">Golfer</label>
                <GlassPicker
                  value={scorer.golferId}
                  onChange={(v)=>updateScorer(idx,"golferId",v)}
                  options={[
                    {value:"",label:"Select…"},
                    ...golfers.filter((g:any)=>g.status==="Active").map((g:any)=>({value:String(g.golfer_id),label:`${g.first_name} ${g.last_name}${g.is_guest?" (G)":""}`}))
                  ]}
                />
              </div>
              <div className="form-group" style={{marginBottom:0}}>
                <label className="form-label">Tee Box</label>
                <GlassPicker
                  value={scorer.courseId}
                  onChange={(v)=>updateScorer(idx,"courseId",v)}
                  options={[
                    {value:"",label:"Select…"},
                    ...availableTees.map((t:any)=>({value:String(t.course_id),label:t.tee_box_name}))
                  ]}
                />
              </div>
            </div>
            {g&&course&&(
              <div style={{marginTop:8,fontSize:13,display:"flex",gap:12,alignItems:"center"}}>
                <span style={{color:"var(--text-muted)"}}>Playing HCP:</span>
                <span style={{fontWeight:700,fontSize:17,color:"var(--green-700)"}}>{phcp}</span>
                {alreadyIn&&<span style={{color:"var(--gold-700)",fontSize:12}}>⚠ Will overwrite</span>}
              </div>
            )}
            {g&&course&&mode==="hole"&&scorer.started&&(
              <div style={{marginTop:8,display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:12,fontWeight:700,background:"var(--green-100)",color:"var(--green-800)",borderRadius:12,padding:"3px 10px"}}>
                  🟢 Live · Hole by Hole
                </span>
                {isResuming&&<span style={{fontSize:11,fontWeight:700,background:"var(--gold-100)",color:"var(--gold-800)",border:"1px solid var(--gold-300)",borderRadius:12,padding:"2px 9px"}}>↩ Resumed · {holesIn}/18</span>}
                {roundComplete&&<span style={{fontSize:11,fontWeight:700,background:"var(--green-100)",color:"var(--green-800)",border:"1px solid var(--green-300)",borderRadius:12,padding:"2px 9px"}}>✓ Complete · 18/18</span>}
              </div>
            )}
            {mode==="total"&&(
              <div className="form-group" style={{marginBottom:0,marginTop:10}}>
                <label className="form-label">Stableford Points</label>
                <input className="form-input" type="number" min="0" max="72" placeholder="e.g. 36" value={scorer.totalPts} onChange={e=>updateScorer(idx,"totalPts",e.target.value)}/>
              </div>
            )}
          </div>
        );
      })}

      {/* Shared Start Scoring button — shown when H×H mode, at least one scorer
           is ready (golfer+tee selected) but not yet started */}
      {mode==="hole"&&selEvent&&scorers.some(s=>s.golferId&&s.courseId&&!s.started)&&(()=>{
        // Only count golfers that haven't started AND don't have a complete round
        const notStartedScorers=scorers.filter(s=>{
          if(!s.golferId||!s.courseId||s.started)return false;
          const gid=parseInt(s.golferId);
          const existingEntry=leaderboard.find((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===gid&&r.entry_type==="Hole-by-Hole");
          if(!existingEntry)return true; // new scorer, needs start
          const existingHoles=holeScores.filter((h:any)=>h.summary_id===existingEntry.summary_id);
          return existingHoles.length<18; // incomplete round can be resumed
        });
        if(!notStartedScorers.length)return null;
        const readyCount=notStartedScorers.length;
        const anyResume=notStartedScorers.some(s=>
          leaderboard.some((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===parseInt(s.golferId)&&r.entry_type==="Hole-by-Hole"));
        const allResume=notStartedScorers.every(s=>
          leaderboard.some((r:any)=>r.event_id===selEvent.event_id&&r.golfer_id===parseInt(s.golferId)&&r.entry_type==="Hole-by-Hole"));
        const label=allResume?"↩ Resume Scoring":anyResume?"▶ Start / Resume Scoring":"▶ Start Scoring";
        const sub=readyCount>1?` (${readyCount} golfers)`:"";
        return(
          <button
            className="btn btn-primary btn-full"
            style={{marginTop:4,marginBottom:8,fontWeight:700,fontSize:16,padding:"15px"}}
            onClick={async()=>{
              for(let i=0;i<scorers.length;i++){
                if(scorers[i].golferId&&scorers[i].courseId&&!scorers[i].started)
                  await startScoring(i);
              }
            }}
          >
            {label}{sub}
          </button>
        );
      })()}
      </div>{/* end collapsible setup section */}

      {/* ── Chevron toggle — always visible once an event is selected ── */}
      {selEvent&&(
        <button
          onClick={()=>setSetupCollapsed(c=>{if(!c)scrollMainTop();return!c;})}
          style={{
            display:"flex",alignItems:"center",justifyContent:"center",gap:6,
            width:"100%",padding:"7px 0",marginBottom:8,
            background:"none",border:"1px solid var(--border)",borderRadius:"var(--radius-md)",
            color:"var(--text-muted)",fontSize:13,fontWeight:600,cursor:"pointer",
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{transform:setupCollapsed?"rotate(180deg)":"rotate(0deg)",transition:"transform 0.2s"}}>
            <polyline points="18 15 12 9 6 15"/>
          </svg>
          {setupCollapsed?"Show event & group selection":"Hide event & group selection"}
        </button>
      )}

      {/* 3: Unified stacked H×H table -- one row per hole, one column per golfer */}
      {mode==="hole"&&selEvent&&scorers.some(s=>s.golferId&&s.courseId&&s.started)&&(()=>{
        const activeScorersFull=scorers
          .map((s,origIdx)=>({...s,origIdx}))
          .filter(s=>s.golferId&&s.courseId&&s.started)
          .map(s=>{
            const g=golfers.find((x:any)=>x.golfer_id===parseInt(s.golferId));
            const course=courses.find((c:any)=>c.course_id===parseInt(s.courseId));
            const phcp=g&&course?calcPlayingHandicap(g.current_handicap_index,course.tee_slope,course.tee_rating,course.par):0;
            const holeCalcs=g&&course?calcHoleScores(s.grossScores,phcp,course):[];
            return{...s,g,course,phcp,holeCalcs};
          });
        if(!activeScorersFull.length)return null;
        const refCourse=activeScorersFull[0].course;
        const ptsClass=(pts:number|null)=>{if(pts===null||pts===undefined)return"";if(pts>=4)return"pts-eagle";if(pts===3)return"pts-birdie";if(pts===2)return"pts-par";if(pts===1)return"pts-bogey";return"pts-zero";};

        // Column header label: first 3 letters of first name (STU); if two
        // players in the group share a first name, fall back to initials (TG/TC).
        const firstNameCounts:Record<string,number>={};
        activeScorersFull.forEach(s=>{const fn=(s.g?.first_name||"").toLowerCase();if(fn)firstNameCounts[fn]=(firstNameCounts[fn]||0)+1;});
        const colLabel=(s:any,i:number)=>{
          const g=s.g;
          if(!g?.first_name)return`P${i+1}`;
          return firstNameCounts[g.first_name.toLowerCase()]>1
            ?`${g.first_name[0]}${g.last_name?.[0]||""}`.toUpperCase()
            :g.first_name.slice(0,3).toUpperCase();
        };

        // ── Side games: Nines (3 players) / Sixes (4 players) ──
        const canNines=activeScorersFull.length===3;
        const canSixes=activeScorersFull.length===4;
        const view=(sideGameView==="nines"&&canNines)||(sideGameView==="sixes"&&canSixes)?sideGameView:"card";
        const firstName=(i:number)=>activeScorersFull[i]?.g?.first_name||`P${i+1}`;
        // Nets recomputed with handicaps reduced to the low man — strokes must be
        // reallocated by stroke index, so shifting the stableford nets won't do.
        let sideScorers:any[]=activeScorersFull;
        if(view!=="card"){
          const minPhcp=Math.min(...activeScorersFull.map(s=>s.phcp));
          sideScorers=activeScorersFull.map(s=>({...s,sidePhcp:s.phcp-minPhcp,sideCalcs:calcHoleScores(s.grossScores,s.phcp-minPhcp,s.course)}));
        }
        const netsByPlayer=view==="card"?[]:sideScorers.map(s=>s.sideCalcs.map((h:any)=>h.net));
        const ninesPts=view==="nines"?Array.from({length:18},(_,h)=>calcNinesHolePoints(netsByPlayer.map(p=>p[h]))):[];
        // Sixes anchor: if the identified member is one of the four scorers,
        // read the pairings from their seat so the chips name *their* partners
        // ("Me & B" vs "Me & C") — easier to recognise than an arbitrary ref.
        // Otherwise fall back to seat 0 (the default reference).
        const sixesRefIdx=view==="sixes"
          ?Math.max(0,activeScorersFull.findIndex((s:any)=>memberGolferId!=null&&s.g?.golfer_id===memberGolferId))
          :0;
        // Seats that can be the anchor's partner (everyone but the anchor).
        const sixesPartnerOpts=[0,1,2,3].filter(i=>i!==sixesRefIdx);
        // Remap stored picks so they're always valid for the current anchor: a
        // pick that lands on the anchor (or is otherwise stale for this anchor)
        // falls back to that segment's slot in the standard distinct-partner
        // rotation. A valid pick — including one the user just tapped — is kept.
        const effectivePartners=sixesPartners.map((p,seg)=>
          p!==sixesRefIdx&&sixesPartnerOpts.includes(p)?p:sixesPartnerOpts[seg]);
        const sixes=view==="sixes"?calcSixes(netsByPlayer,effectivePartners,sixesRefIdx):null;
        const teamLabel=(t:number[])=>t.map(firstName).join(" & ");
        return(
          <div style={{marginTop:8,marginBottom:24}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,marginBottom:8,flexWrap:"wrap"}}>
              <div className="card-title" style={{marginBottom:0}}>Score Sheet</div>
              {(canNines||canSixes)&&(
                <div style={{display:"inline-flex",gap:3,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:18,padding:3}}>
                  {[{v:"card",l:"Scorecard"},canNines?{v:"nines",l:"Nines"}:{v:"sixes",l:"Sixes"}].map((o:any)=>(
                    <button key={o.v} onClick={()=>setSideGameView(o.v)} style={{border:"none",cursor:"pointer",borderRadius:15,padding:"5px 12px",fontSize:15,fontWeight:700,background:view===o.v?"var(--green-800)":"transparent",color:view===o.v?"white":"var(--text-muted)",transition:"background 0.15s"}}>{o.l}</button>
                  ))}
                </div>
              )}
            </div>

            {/* ── Nines: 5/3/1 pool per hole on reduced-handicap nets ── */}
            {view==="nines"&&(
              <div className={`score-grid${sheetStuck?" stuck":""}`}>
                <div ref={sheetSentinelRef} style={{height:1}}/>
                <div className="score-head-mask"/>
                <table className="score-table" style={{minWidth:`${80+sideScorers.length*52}px`}}>
                  <thead>
                    <tr>
                      <th style={{width:36}}>#</th>
                      <th style={{width:32}}>Par</th>
                      <th style={{width:28,color:"var(--green-300)",fontSize:13}}>SI</th>
                      {sideScorers.map((s:any,i:number)=>(
                        <th key={i} style={{minWidth:48}}>
                          <span style={{fontSize:21}}>{colLabel(s,i)}</span>
                        </th>
                      ))}
                    </tr>
                    <tr className="score-subhead">
                      <th/>
                      <th/>
                      <th/>
                      {sideScorers.map((s:any,i:number)=>(
                        <th key={i} style={{fontSize:11,fontWeight:400}}><span style={{opacity:0.8}}>off {s.sidePhcp}</span></th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({length:18},(_,holeIdx)=>{
                      const hp=ninesPts[holeIdx];
                      const row=(
                        <tr key={`h${holeIdx}`}>
                          <td style={{fontWeight:600}}>{holeIdx+1}</td>
                          <td>{refCourse?.hole_pars[holeIdx]}</td>
                          <td style={{color:"var(--text-muted)",fontSize:14}}>{refCourse?.hole_stroke_indices?.[holeIdx]??""}</td>
                          {sideScorers.map((s:any,si:number)=>{
                            const gross=s.grossScores[holeIdx];
                            const p=hp[si];
                            return(
                              <td key={si} style={{padding:"3px 2px",textAlign:"center"}}>
                                {gross?(
                                  <span style={{fontWeight:800,fontSize:21,cursor:"pointer",color:p==null?"var(--text-muted)":p>=4?"var(--gold-700)":p===3?"var(--green-700)":"var(--text-muted)"}} onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>{p==null?"–":p}</span>
                                ):(
                                  <div className="score-tap-cell" onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>+</div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                      if(holeIdx===8||holeIdx===17){
                        const [from,to]=holeIdx===8?[0,9]:[9,18];
                        const sub=(
                          <tr key={holeIdx===8?"nf9":"nb9"} style={{background:"var(--green-100)",borderTop:"2px solid var(--green-600)"}}>
                            <td colSpan={3} style={{fontWeight:700,fontSize:17,textAlign:"left",paddingLeft:6,color:"var(--green-800)",textTransform:"uppercase",letterSpacing:"0.05em"}}>{holeIdx===8?"F9":"B9"}</td>
                            {sideScorers.map((_s:any,si:number)=>{
                              const t=ninesPts.slice(from,to).reduce((sum:number,ph:any)=>sum+(ph[si]??0),0);
                              const any=ninesPts.slice(from,to).some((ph:any)=>ph[si]!=null);
                              return <td key={si} style={{textAlign:"center",fontWeight:700,fontSize:19,color:"var(--green-800)"}}>{any?t:""}</td>;
                            })}
                          </tr>
                        );
                        return [row,sub];
                      }
                      return row;
                    })}
                    <tr style={{background:"var(--green-50)",borderTop:"2px solid var(--green-600)"}}>
                      <td colSpan={3} style={{fontWeight:700,textAlign:"left",paddingLeft:6,fontSize:17,textTransform:"uppercase"}}>Total</td>
                      {sideScorers.map((_s:any,si:number)=>{
                        const t=ninesPts.reduce((sum:number,ph:any)=>sum+(ph[si]??0),0);
                        const any=ninesPts.some((ph:any)=>ph[si]!=null);
                        return <td key={si} style={{textAlign:"center",fontWeight:800,fontSize:21,color:"var(--green-700)"}}>{any?t:""}</td>;
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {/* ── Sixes: 2v2 best-ball skins, teams rotate every 6 holes ── */}
            {view==="sixes"&&sixes&&(
              <div>
                <div style={{marginBottom:10,textAlign:"left"}}>
                  {[0,1,2].map(seg=>(
                    <div key={seg} style={{display:"flex",alignItems:"center",gap:6,marginBottom:6,flexWrap:"wrap"}}>
                      <span style={{fontSize:14,fontWeight:700,color:"var(--green-800)"}}>#{seg*6+1}–{seg*6+6}</span>
                      {sixesPartnerOpts.map(p=>{
                        const sel=effectivePartners[seg]===p;
                        return(
                          <button key={p} onClick={()=>setSixesPartners(prev=>prev.map((v,i)=>i===seg?p:v))}
                            style={{cursor:"pointer",borderRadius:14,padding:"4px 10px",fontSize:12,fontWeight:700,border:`1.5px solid ${sel?"var(--green-600)":"var(--border)"}`,background:sel?"var(--green-50)":"var(--surface)",color:sel?"var(--green-800)":"var(--text-muted)"}}>
                            {firstName(sixesRefIdx)} & {firstName(p)}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  <div style={{fontSize:11,color:"var(--text-muted)"}}>Pick {firstName(sixesRefIdx)}'s partner for each stretch — the other two are the opposing team.</div>
                </div>
                <div className={`score-grid${sheetStuck?" stuck":""}`}>
                  <div ref={sheetSentinelRef} style={{height:1}}/>
                  <div className="score-head-mask"/>
                  <table className="score-table" style={{minWidth:`${80+sideScorers.length*52}px`}}>
                    <thead>
                      <tr>
                        <th style={{width:36}}>#</th>
                        <th style={{width:32}}>Par</th>
                        <th style={{width:28,color:"var(--green-300)",fontSize:13}}>SI</th>
                        {sideScorers.map((s:any,i:number)=>(
                          <th key={i} style={{minWidth:48}}>
                            <span style={{fontSize:21}}>{colLabel(s,i)}</span>
                          </th>
                        ))}
                      </tr>
                      <tr className="score-subhead">
                        <th/>
                        <th/>
                        <th/>
                        {sideScorers.map((s:any,i:number)=>(
                          <th key={i} style={{fontSize:11,fontWeight:400}}><span style={{opacity:0.8}}>off {s.sidePhcp}</span></th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({length:18},(_,holeIdx)=>{
                        const seg=Math.min(2,Math.floor(holeIdx/6));
                        const [A,B]=sixes.teamsBySegment[seg];
                        const res=sixes.holes[holeIdx];
                        const winnerTeam=res.winner===0?A:res.winner===1?B:null;
                        const row=(
                          <tr key={`h${holeIdx}`}>
                            <td style={{fontWeight:600}}>{holeIdx+1}</td>
                            <td>{refCourse?.hole_pars[holeIdx]}</td>
                            <td style={{color:"var(--text-muted)",fontSize:14}}>{refCourse?.hole_stroke_indices?.[holeIdx]??""}</td>
                            {sideScorers.map((s:any,si:number)=>{
                              const gross=s.grossScores[holeIdx];
                              const onWin=!!winnerTeam&&winnerTeam.includes(si);
                              const d=res.running[si];
                              const label=!res.played?"·":res.winner==null?"–":d>0?`+${d}`:`${d}`;
                              const color=onWin?"var(--gold-800)":!res.played||res.winner==null?"var(--text-muted)":d>0?"var(--green-700)":d<0?"var(--red-600)":"var(--text-muted)";
                              return(
                                <td key={si} style={{padding:"3px 2px",textAlign:"center",background:onWin?"var(--gold-100)":undefined}}>
                                  {gross?(
                                    <span style={{fontWeight:onWin?800:600,fontSize:21,color,cursor:"pointer"}} onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>{label}</span>
                                  ):(
                                    <div className="score-tap-cell" onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>+</div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                        // Team-change divider ahead of holes 1, 7 and 13
                        if(holeIdx%6===0){
                          const divider=(
                            <tr key={`seg${seg}`} style={{background:"var(--green-100)",borderTop:"2px solid var(--green-600)"}}>
                              <td colSpan={3+sideScorers.length} style={{textAlign:"left",paddingLeft:6,fontWeight:700,fontSize:14,color:"var(--green-800)"}}>
                                {holeIdx+1}–{holeIdx+6} · {teamLabel(A)} vs {teamLabel(B)}
                              </td>
                            </tr>
                          );
                          return [divider,row];
                        }
                        return row;
                      })}
                      <tr style={{background:"var(--green-50)",borderTop:"2px solid var(--green-600)"}}>
                        <td colSpan={3} style={{fontWeight:700,textAlign:"left",paddingLeft:6,fontSize:17,textTransform:"uppercase"}}>Skins</td>
                        {sideScorers.map((_s:any,si:number)=>{
                          const d=sixes.playerDiff[si];
                          return <td key={si} style={{textAlign:"center",fontWeight:800,fontSize:21,color:d>0?"var(--green-700)":d<0?"var(--red-600)":"var(--text-muted)"}}>{d>0?`+${d}`:d}</td>;
                        })}
                      </tr>
                    </tbody>
                  </table>
                  {sixes.forfeited>0&&(
                    <div style={{fontSize:11,color:"var(--text-muted)",marginTop:6,textAlign:"left"}}>
                      {sixes.forfeited} skin{sixes.forfeited>1?"s":""} {sixes.holes[17].played?"unclaimed after 18 — forfeited.":"riding."}
                    </div>
                  )}
                </div>
              </div>
            )}

            {view==="card"&&<div className={`score-grid${sheetStuck?" stuck":""}`}>
              <div ref={sheetSentinelRef} style={{height:1}}/>
              <div className="score-head-mask"/>
              <table className="score-table" style={{minWidth:`${80+activeScorersFull.length*52}px`}}>
                <thead>
                  <tr>
                    <th style={{width:36}}>#</th>
                    <th style={{width:32}}>Par</th>
                    <th style={{width:28,color:"var(--green-300)",fontSize:13}}>SI</th>
                    {activeScorersFull.map((s,i)=>(
                      <th key={i} style={{minWidth:48}}>
                        <span style={{fontSize:21}}>{colLabel(s,i)}</span>
                      </th>
                    ))}
                  </tr>
                  <tr className="score-subhead">
                    <th/>
                    <th/>
                    <th/>
                    {activeScorersFull.map((s,i)=>(
                      <th key={i} style={{fontSize:11,fontWeight:400}}><span style={{opacity:0.8}}>{s.course?.tee_box_name} · {s.phcp}</span></th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({length:18},(_,holeIdx)=>{
                    const holeRow=(
                      <tr key={`h${holeIdx}`} style={holeIdx===8?{borderBottom:"3px solid var(--green-600)"}:{}}>
                        <td style={{fontWeight:600}}>{holeIdx+1}</td>
                        <td>{refCourse?.hole_pars[holeIdx]}</td>
                        <td style={{color:"var(--text-muted)",fontSize:14}}>{refCourse?.hole_stroke_indices?.[holeIdx]??""}</td>
                        {activeScorersFull.map((s,si)=>{
                          const h=s.holeCalcs[holeIdx]||{} as {points?:number|null,gross?:number|null,par?:number};
                          const pts=h.points;
                          const gross=s.grossScores[holeIdx];
                          const par=refCourse?.hole_pars?.[holeIdx]??4;
                          return(
                            <td key={si} className={`score-input-cell ${ptsClass(pts)}`} style={{padding:"3px 2px",textAlign:"center"}}>
                              {gross?(
                                // Wrapper is sized to the gross symbol only, so centering aligns
                                // gross numbers down the column; the pts superscript hangs off it
                                // absolutely (left:100% + gap clears the dbl/eagle outline rings).
                                <span style={{position:"relative",display:"inline-flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}} onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>
                                  <ScoreSymbol gross={parseInt(gross)} par={par}/>
                                  {pts!=null&&<span style={{position:"absolute",left:"50%",marginLeft:18,top:-3,fontSize:18,fontWeight:700,color:"var(--green-700)",lineHeight:1}}>{pts}</span>}
                                </span>
                              ):(
                                <div className="score-tap-cell" onClick={()=>setScoreModal({scorerIdx:s.origIdx,holeIdx})}>+</div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                    // After hole 9: show front 9 subtotal
                    if(holeIdx===8){
                      const subtotalRow=(
                        <tr key="front9" style={{background:"var(--green-100)",borderTop:"2px solid var(--green-600)"}}>
                          <td colSpan={3} style={{fontWeight:700,fontSize:17,textAlign:"left",paddingLeft:6,color:"var(--green-800)",textTransform:"uppercase",letterSpacing:"0.05em"}}>F9</td>
                          {activeScorersFull.map((s,si)=>{
                            const front9pts=s.holeCalcs.slice(0,9).reduce((sum:number,h:any)=>sum+(h.points??0),0);
                            const front9gross=s.grossScores.slice(0,9).reduce((sum:number,v:string)=>sum+(parseInt(v)||0),0);
                            const hasAny=s.grossScores.slice(0,9).some((v:string)=>!!v);
                            return(
                              <td key={si} style={{textAlign:"center",verticalAlign:"middle"}}>
                                {hasAny?(
                                  <span style={{display:"inline-flex",alignItems:"baseline",gap:2}}>
                                    <span style={{fontWeight:700,fontSize:24,color:"var(--green-800)"}}>{front9gross}</span>
                                    <span style={{fontSize:18,fontWeight:700,color:"var(--green-700)",lineHeight:1,alignSelf:"flex-start",marginTop:1}}>{front9pts}</span>
                                  </span>
                                ):""}
                              </td>
                            );
                          })}
                        </tr>
                      );
                      return[holeRow,subtotalRow];
                    }
                    // After hole 18: show back 9 subtotal just before total row
                    if(holeIdx===17){
                      const subtotalRow=(
                        <tr key="back9" style={{background:"var(--green-100)",borderTop:"1px solid var(--green-400)"}}>
                          <td colSpan={3} style={{fontWeight:700,fontSize:17,textAlign:"left",paddingLeft:6,color:"var(--green-800)",textTransform:"uppercase",letterSpacing:"0.05em"}}>B9</td>
                          {activeScorersFull.map((s,si)=>{
                            const back9pts=s.holeCalcs.slice(9,18).reduce((sum:number,h:any)=>sum+(h.points??0),0);
                            const back9gross=s.grossScores.slice(9,18).reduce((sum:number,v:string)=>sum+(parseInt(v)||0),0);
                            const hasAny=s.grossScores.slice(9,18).some((v:string)=>!!v);
                            return(
                              <td key={si} style={{textAlign:"center",verticalAlign:"middle"}}>
                                {hasAny?(
                                  <span style={{display:"inline-flex",alignItems:"baseline",gap:2}}>
                                    <span style={{fontWeight:700,fontSize:24,color:"var(--green-800)"}}>{back9gross}</span>
                                    <span style={{fontSize:18,fontWeight:700,color:"var(--green-700)",lineHeight:1,alignSelf:"flex-start",marginTop:1}}>{back9pts}</span>
                                  </span>
                                ):""}
                              </td>
                            );
                          })}
                        </tr>
                      );
                      return[holeRow,subtotalRow];
                    }
                    return holeRow;
                  })}
                  <tr style={{background:"var(--green-50)",borderTop:"2px solid var(--green-600)"}}>
                    <td colSpan={3} style={{fontWeight:700,textAlign:"left",paddingLeft:6,fontSize:17,textTransform:"uppercase"}}>Total</td>
                    {activeScorersFull.map((s,si)=>{
                      const totalPts=s.holeCalcs.reduce((sum:number,h:any)=>sum+(h.points??0),0);
                      const totalGross=s.grossScores.reduce((sum:number,v:string)=>sum+(parseInt(v)||0),0);
                      const hasAny=s.grossScores.some((v:string)=>!!v);
                      return(
                        <td key={si} style={{textAlign:"center",verticalAlign:"middle"}}>
                          {hasAny?(
                            <span style={{display:"inline-flex",alignItems:"baseline",gap:2}}>
                              <span style={{fontWeight:700,fontSize:24,color:"var(--green-700)"}}>{totalGross}</span>
                              <span style={{fontSize:18,fontWeight:700,color:"var(--green-600)",lineHeight:1,alignSelf:"flex-start",marginTop:1}}>{totalPts}</span>
                            </span>
                          ):""}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>}
          </div>
        );
      })()}

      {/* ── Slide-to-Submit ── */}
      {(()=>{
        const label=canSubmit
          ?`Slide to Submit (${readyToSubmitCount})`
          :"Slide to Submit";
        const pct=Math.min(slideSubmitX/slideThresholdFor(slideSubmitRef),1);
        const confirmed=pct>=1;
        const thumbSize=44+pct*6;
        return(
          <div
            style={{marginTop:4,position:"relative",height:56,borderRadius:28,background:canSubmit?"var(--green-800)":"var(--border-md)",overflow:"hidden",touchAction:"pan-y",userSelect:"none",opacity:canSubmit?1:0.55,cursor:canSubmit?"pointer":"not-allowed"}}
            ref={slideSubmitRef}
            onPointerDown={e=>{
              if(!canSubmit)return;
              e.currentTarget.setPointerCapture(e.pointerId);
              slideStartSubmit.current={x:e.clientX,y:e.clientY};
              setSlideSubmitX(0);
            }}
            onPointerMove={e=>{
              if(!canSubmit)return;
              const st=slideStartSubmit.current;
              if(!st)return;
              if(!slidingSubmit.current){
                const dx=e.clientX-st.x,dy=e.clientY-st.y;
                if(Math.abs(dy)>Math.abs(dx)){if(Math.abs(dy)>12)slideStartSubmit.current=null;return;}
                if(dx<10)return;
                slidingSubmit.current=true;
              }
              const rect=slideSubmitRef.current?.getBoundingClientRect();
              if(!rect)return;
              setSlideSubmitX(Math.max(0,e.clientX-rect.left-26));
            }}
            onPointerUp={()=>{
              slideStartSubmit.current=null;
              if(!slidingSubmit.current)return;
              slidingSubmit.current=false;
              if(slideSubmitX>=slideThresholdFor(slideSubmitRef)){
                handleSubmitAll();
              }
              setSlideSubmitX(0);
            }}
            onPointerCancel={()=>{slideStartSubmit.current=null;slidingSubmit.current=false;setSlideSubmitX(0);}}
          >
            {/* golf hole at the end of the track — slide the ball into it */}
            <div style={{position:"absolute",top:"50%",right:6,transform:"translateY(-50%)",width:44,height:44,borderRadius:"50%",background:"radial-gradient(circle at 35% 30%, #2e2e2e, #000 72%)",boxShadow:"inset 0 3px 6px rgba(0,0,0,0.9), 0 1px 0 rgba(255,255,255,0.18)",pointerEvents:"none"}}/>
            {/* thumb — golf ball */}
            <div style={{
              position:"absolute",
              top:"50%",left:4+slideSubmitX,
              width:thumbSize,height:thumbSize,
              transform:"translateY(-50%)",
              borderRadius:"50%",
              background:"white",
              display:"flex",alignItems:"center",justifyContent:"center",
              transition:slidingSubmit.current?"none":"left 0.3s ease",
              boxShadow:"0 2px 10px rgba(0,0,0,0.35)",
            }}>
              {confirmed
                ? <svg width={thumbSize*0.62} height={thumbSize*0.62} viewBox="0 0 24 24" fill="none">
                    <line x1="7" y1="3" x2="7" y2="20" stroke="#1f2937" strokeWidth="2" strokeLinecap="round"/>
                    <path d="M7 3 L19 6.5 L7 10 Z" fill="#16a34a" stroke="#16a34a" strokeLinejoin="round"/>
                    <ellipse cx="10" cy="20.5" rx="6" ry="2" fill="#1f2937" opacity="0.35"/>
                  </svg>
                : <svg width={thumbSize} height={thumbSize} viewBox="0 0 100 100" fill="none" style={{transform:`rotate(${slideSubmitX*2.4}deg)`,transition:slidingSubmit.current?"none":"transform 0.3s ease"}}>
                    <circle cx="50" cy="50" r="46" stroke="black" strokeWidth="8"/>
                    <circle cx="62" cy="38" r="5" fill="black"/>
                    <circle cx="54" cy="52" r="5" fill="black"/>
                    <circle cx="68" cy="54" r="5" fill="black"/>
                    <circle cx="46" cy="65" r="5" fill="black"/>
                    <circle cx="60" cy="67" r="5" fill="black"/>
                  </svg>
              }
            </div>
            {/* label — truly centered, no padding offset */}
            <div style={{
              position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",
              fontSize:15,fontWeight:700,color:"white",letterSpacing:"0.02em",
              opacity:1-pct*0.7,pointerEvents:"none"
            }}>
              {label}
            </div>
          </div>
        );
      })()}

      {/* ── Finalize confirmation modal ── */}
      {showFinalizeConfirm&&selEvent&&(
        <div style={{position:"fixed",inset:0,zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",background:"rgba(0,0,0,0.55)",padding:24}}>
          <div style={{background:"var(--surface)",borderRadius:"var(--radius-lg)",padding:28,maxWidth:340,width:"100%",boxShadow:"0 8px 40px rgba(0,0,0,0.35)"}}>
            <div style={{fontSize:20,fontWeight:800,color:"var(--green-900)",marginBottom:8}}>Finalize Event?</div>
            <p style={{fontSize:14,color:"var(--text-secondary)",lineHeight:1.6,marginBottom:20}}>
              This will mark <strong>{selEvent.event_name||"this event"}</strong> as <strong>Completed</strong>, locking all scores and calculating payouts. This cannot be undone.
            </p>
            <div style={{display:"flex",gap:10}}>
              <button
                onClick={()=>setShowFinalizeConfirm(false)}
                style={{flex:1,padding:"12px 0",borderRadius:"var(--radius-md)",border:"1.5px solid var(--border)",background:"var(--surface)",fontSize:15,fontWeight:700,color:"var(--text-secondary)",cursor:"pointer"}}
              >Cancel</button>
              <button
                onClick={()=>{
                  setShowFinalizeConfirm(false);
                  const finalizedEvents=(events||[]).map((e:any)=>e.event_id===selEvent.event_id?{...e,status:"Completed"}:e);
                  setEvents((p:any)=>p.map((e:any)=>e.event_id===selEvent.event_id?{...e,status:"Completed"}:e));
                  setScoreEventId("");
                  setScorers([emptyScorer()]);
                  showSuccess("Event finalized and marked Completed!");
                  // Preview-mode dummy events (negative id) live only in memory —
                  // never fire server recap generation or the history rebuild for them.
                  if(selEvent.event_id<0)return;
                  // Fire-and-forget: generate AI recap server-side after event is
                  // finalized. Does not block the UI, but a FAILURE IS REPORTED --
                  // this used to swallow every error with .catch(()=>{}), which is
                  // how the Oct 3 2026 event sat with no recap for three days before
                  // anyone noticed. The function itself now tolerates the finalize
                  // race (it re-reads status), so anything surfacing here is a real
                  // fault worth an admin seeing immediately.
                  // Non-OK HTTP and {error} bodies both count as failures: the
                  // function returns 500 + {error} for an ineligible event, so
                  // checking only the network promise would still hide those.
                  fetch(`${SUPABASE_URL}/functions/v1/generate-event-recap`,{
                    method:"POST",
                    headers:{"Content-Type":"application/json","Authorization":"Bearer "+SUPABASE_KEY},
                    body:JSON.stringify({event_id:selEvent.event_id}),
                  }).then(async(res:any)=>{
                    const data=await res.json().catch(()=>({}));
                    if(!res.ok||data?.error){
                      throw new Error(data?.error||`HTTP ${res.status}`);
                    }
                  }).catch(reportWriteError("AI recap generation"));
                  // Fire-and-forget: rebuild the recap anti-repeat state so this
                  // event's history rows exist before anyone views it. Reads never
                  // write, so without this the first viewer would compose against
                  // an empty window. Seeded + idempotent => replaying the whole
                  // chain is always safe. Failure is silent; an admin can re-run
                  // it from Admin > Events.
                  runBeatHistoryRebuild(finalizedEvents);
                }}
                style={{flex:1,padding:"12px 0",borderRadius:"var(--radius-md)",border:"none",background:"#78350f",fontSize:15,fontWeight:700,color:"white",cursor:"pointer"}}
              >Yes, Finalize</button>
            </div>
          </div>
        </div>
      )}

      {/* Finalize Event — shown once the event is In-Progress and has scored entries */}
      {selEvent&&(selEvent.status==="In-Progress"||selEvent.status==="Pairings Set")&&
       leaderboard.filter((r:any)=>r.event_id===selEvent.event_id).length>0&&(
        <div style={{marginTop:24,borderTop:"2px solid var(--border)",paddingTop:18}}>
          <div style={{fontSize:13,fontWeight:700,color:"var(--text-muted)",textTransform:"uppercase",letterSpacing:"0.07em",marginBottom:6}}>Finalize Event</div>
          <p style={{fontSize:14,color:"var(--text-secondary)",marginBottom:14,lineHeight:1.5}}>
            All scores entered? Mark this event <strong>Completed</strong> to lock it in, calculate payouts, and move it off the active scoring list.
            <br/><span style={{fontSize:13,color:"var(--text-muted)"}}>{leaderboard.filter((r:any)=>r.event_id===selEvent.event_id).length} score{leaderboard.filter((r:any)=>r.event_id===selEvent.event_id).length!==1?"s":""} recorded.</span>
          </p>
          {/* ── Slide-to-Finalize ── */}
          {(()=>{
            const pct=Math.min(slideFinalizeX/slideThresholdFor(slideFinalizeRef),1);
            const confirmed=pct>=1;
            return(
              <div
                style={{position:"relative",height:56,borderRadius:28,background:"#78350f",overflow:"hidden",touchAction:"pan-y",userSelect:"none"}}
                ref={slideFinalizeRef}
                onPointerDown={e=>{
                  e.currentTarget.setPointerCapture(e.pointerId);
                  slideStartFinalize.current={x:e.clientX,y:e.clientY};
                  setSlideFinalizeX(0);
                }}
                onPointerMove={e=>{
                  const st=slideStartFinalize.current;
                  if(!st)return;
                  if(!slidingFinalize.current){
                    const dx=e.clientX-st.x,dy=e.clientY-st.y;
                    if(Math.abs(dy)>Math.abs(dx)){if(Math.abs(dy)>12)slideStartFinalize.current=null;return;}
                    if(dx<10)return;
                    slidingFinalize.current=true;
                  }
                  const rect=slideFinalizeRef.current?.getBoundingClientRect();
                  if(!rect)return;
                  setSlideFinalizeX(Math.max(0,e.clientX-rect.left-26));
                }}
                onPointerUp={()=>{
                  slideStartFinalize.current=null;
                  if(!slidingFinalize.current)return;
                  slidingFinalize.current=false;
                  if(slideFinalizeX>=slideThresholdFor(slideFinalizeRef)){
                    setShowFinalizeConfirm(true);
                  }
                  setSlideFinalizeX(0);
                }}
                onPointerCancel={()=>{slideStartFinalize.current=null;slidingFinalize.current=false;setSlideFinalizeX(0);}}
              >
                {/* golf hole at the end of the track — slide the ball into it */}
                <div style={{position:"absolute",top:"50%",right:6,transform:"translateY(-50%)",width:44,height:44,borderRadius:"50%",background:"radial-gradient(circle at 35% 30%, #2e2e2e, #000 72%)",boxShadow:"inset 0 3px 6px rgba(0,0,0,0.9), 0 1px 0 rgba(255,255,255,0.18)",pointerEvents:"none"}}/>
                {/* thumb — golf ball */}
                {(()=>{const ts=44+pct*6;return(
                <div style={{
                  position:"absolute",top:"50%",left:4+slideFinalizeX,
                  width:ts,height:ts,transform:"translateY(-50%)",
                  borderRadius:"50%",background:"white",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  transition:slidingFinalize.current?"none":"left 0.3s ease",
                  boxShadow:"0 2px 10px rgba(0,0,0,0.35)"
                }}>
                  {confirmed
                    ? <svg width={ts*0.62} height={ts*0.62} viewBox="0 0 24 24" fill="none">
                        <line x1="7" y1="3" x2="7" y2="20" stroke="#1f2937" strokeWidth="2" strokeLinecap="round"/>
                        <path d="M7 3 L19 6.5 L7 10 Z" fill="#d97706" stroke="#d97706" strokeLinejoin="round"/>
                        <ellipse cx="10" cy="20.5" rx="6" ry="2" fill="#1f2937" opacity="0.35"/>
                      </svg>
                    : <svg width={ts} height={ts} viewBox="0 0 100 100" fill="none" style={{transform:`rotate(${slideFinalizeX*2.4}deg)`,transition:slidingFinalize.current?"none":"transform 0.3s ease"}}>
                        <circle cx="50" cy="50" r="46" stroke="black" strokeWidth="8"/>
                        <circle cx="62" cy="38" r="5" fill="black"/>
                        <circle cx="54" cy="52" r="5" fill="black"/>
                        <circle cx="68" cy="54" r="5" fill="black"/>
                        <circle cx="46" cy="65" r="5" fill="black"/>
                        <circle cx="60" cy="67" r="5" fill="black"/>
                      </svg>
                  }
                </div>);})()}
                <div style={{
                  position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",
                  fontSize:15,fontWeight:700,color:"white",letterSpacing:"0.02em",
                  opacity:1-pct*0.7,pointerEvents:"none"
                }}>
                  Slide to Finalize
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── Bottom status bar: connectivity + queued writes ── */}
      {mode==="hole"&&selEvent&&(
        <div style={{marginTop:16,display:"flex",alignItems:"center",gap:8,padding:"8px 12px",borderRadius:"var(--radius-md)",background:isOnline?"var(--green-50)":"#fff8e1",border:`1px solid ${isOnline?"var(--green-200)":"#ffe082"}`,fontSize:12,color:isOnline?"var(--green-800)":"#7c6500"}}>
          <span style={{width:8,height:8,borderRadius:"50%",background:isOnline?"var(--green-500)":"#f59e0b",display:"inline-block",flexShrink:0}}/>
          {isOnline
            ?(queuedCount>0?`Online — syncing ${queuedCount} queued score${queuedCount>1?"s":""}…`:"Online — scores saving in real time")
            :`Offline — ${queuedCount>0?`${queuedCount} score${queuedCount>1?"s":""} queued, will sync when reconnected`:"scores will queue when entered"}`
          }
        </div>
      )}

      {/* ── Bottom toast (confirmation / error) — no page jump ── */}
      {scoreMsg&&(
        <div style={{marginTop:10,padding:"12px 16px",borderRadius:"var(--radius-md)",background:scoreMsg.ok?"var(--green-50)":"var(--red-100)",border:`1px solid ${scoreMsg.ok?"var(--green-300)":"var(--red-400)"}`,color:scoreMsg.ok?"var(--green-800)":"var(--red-600)",fontSize:14,display:"flex",alignItems:"center",gap:8}}>
          <span>{scoreMsg.ok?"✓":"⚠"}</span>{scoreMsg.text}
        </div>
      )}
      {/* ── Score entry modal (tap a hole cell to score it) ── */}
      {scoreModal&&(()=>{
        const s=scorers[scoreModal.scorerIdx];
        if(!s)return null;
        const g=golfers.find((x:any)=>x.golfer_id===parseInt(s.golferId));
        const course=courses.find((c:any)=>c.course_id===parseInt(s.courseId));
        const par=course?.hole_pars?.[scoreModal.holeIdx]??4;
        const currentVal=s.grossScores[scoreModal.holeIdx];
        const pick=(val:number)=>{
          updateGross(scoreModal.scorerIdx,scoreModal.holeIdx,String(val));
          setScoreModal(null);
        };
        const clearScore=()=>{
          updateGross(scoreModal.scorerIdx,scoreModal.holeIdx,"");
          setScoreModal(null);
        };
        return(
          <div className="modal-overlay" onClick={()=>setScoreModal(null)}>
            <div className="modal-sheet score-modal-sheet" style={{paddingBottom:124}} onClick={e=>e.stopPropagation()}>
              <div className="score-modal-title">Hole {scoreModal.holeIdx+1} · Par {par}</div>
              <div className="score-modal-name">{g?`${g.first_name} ${g.last_name}`:"Golfer"}</div>
              <div className="score-btn-grid">
                {Array.from({length:9},(_,i)=>i+1).map(n=>(
                  <div key={n} className="score-pick-btn" onClick={()=>pick(n)} style={{outline:currentVal===String(n)?"2px solid var(--green-500)":undefined}}>
                    <ScoreSymbol gross={n} par={par}/>
                  </div>
                ))}
              </div>
              <div style={{display:"flex",gap:8,marginBottom:0}}>
                {currentVal&&(
                  <button className="btn btn-danger" style={{flex:1}} onClick={clearScore}>Clear Score</button>
                )}
                <button className="btn btn-outline" style={{flex:1}} onClick={()=>setScoreModal(null)}>Cancel</button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
