package io.github.infosovereignstack.realm;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * What the ship told us lately about chats, kept while the service runs, so
 * the page can pick up where it left off when it opens instead of asking the
 * ship for everything again.
 *
 * [since] names one unbroken stretch of listening. While it stays the same,
 * nothing was missed: whoever has seen everything up to event n in it only
 * needs the events after n. A new channel starts a new stretch.
 */
class Feed {
    private static final int MAX_EVENTS = 600;
    private static final int MAX_CHARS = 2_000_000;

    private static class Entry {
        long n;
        String app, path, json;
    }

    private final ArrayDeque<Entry> entries = new ArrayDeque<>();
    /** the newest summary (unread counts) of each conversation: only the last one matters */
    private final JSONObject activity = new JSONObject();
    private int chars = 0;
    private long n = 0;
    private long since = 0;

    static boolean keeps(String app, String path) {
        return "/v4".equals(path) && ("chat".equals(app) || "channels".equals(app) || "activity".equals(app));
    }

    /** Events may have been missed: a new stretch begins. */
    synchronized void restart() {
        entries.clear();
        chars = 0;
        Iterator<String> it = activity.keys();
        while (it.hasNext()) {
            it.next();
            it.remove();
        }
        since = Math.max(since + 1, System.currentTimeMillis());
    }

    synchronized long since() {
        return since;
    }

    /** Keeps an event; returns its number. */
    synchronized long add(String app, String path, JSONObject json) {
        n++;
        if ("activity".equals(app)) {
            JSONObject sums = json.optJSONObject("activity");
            if (sums != null) {
                Iterator<String> it = sums.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    try {
                        activity.put(k, sums.opt(k));
                    } catch (org.json.JSONException ignored) {
                    }
                }
            }
            return n;
        }
        Entry e = new Entry();
        e.n = n;
        e.app = app;
        e.path = path;
        e.json = json.toString();
        entries.add(e);
        chars += e.json.length();
        boolean dropped = false;
        while (entries.size() > MAX_EVENTS || chars > MAX_CHARS) {
            chars -= entries.poll().json.length();
            dropped = true;
        }
        if (dropped) lost = entries.isEmpty() ? n : entries.peek().n - 1;
        return n;
    }

    /** the newest event no longer kept */
    private long lost = 0;

    /**
     * The events after [after], and whether that's all there was in the stretch
     * [from]: false when the page last looked before a break, or too long ago.
     */
    synchronized JSONObject after(long from, long after) throws org.json.JSONException {
        JSONObject o = new JSONObject();
        boolean whole = since != 0 && from == since && after >= lost;
        JSONArray facts = new JSONArray();
        for (Entry e : entries) {
            if (from == since && e.n <= after) continue;
            facts.put(new JSONObject().put("app", e.app).put("path", e.path).put("json", e.json));
        }
        return o.put("since", since).put("n", n).put("whole", whole)
                .put("facts", facts).put("activity", new JSONObject(activity.toString()));
    }
}
