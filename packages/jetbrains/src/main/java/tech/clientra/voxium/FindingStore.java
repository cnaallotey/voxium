package tech.clientra.voxium;

import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.RangeMarker;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.vfs.VirtualFile;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import tech.clientra.voxium.engine.Finding;
import tech.clientra.voxium.engine.Placement;

/**
 * The findings of the last check by file, each with a marker in the document that moves with the edits made after it, so
 * that an import keeps its highlight while the next check is on its way. Everything needs a read action, except clear.
 */
final class FindingStore {
    private record Entry(List<Finding> findings, Document document, List<Placed> placed) {}

    private final Map<VirtualFile, Entry> entries = new HashMap<>();

    /**
     * Take in a check. A document that changed since its text went to the engine keeps its older findings, as their
     * places are right and those of this check are not; the change has asked for the next check already. Findings that
     * are where they were keep their markers too, which the quick fixes on the screen point at.
     *
     * @param stamps the modification stamps of the documents with unsaved changes, when their text was read
     * @return whether an open document has something else to show than before
     */
    synchronized boolean update(Map<VirtualFile, List<Finding>> found, Map<VirtualFile, Long> stamps) {
        FileDocumentManager documents = FileDocumentManager.getInstance();
        Map<VirtualFile, Entry> before = new HashMap<>(entries);
        entries.clear();
        boolean live = VoxiumSettings.get().getState().checkOnType;
        boolean changed = false;
        for (Map.Entry<VirtualFile, List<Finding>> e : found.entrySet()) {
            VirtualFile file = e.getKey();
            Document document = documents.getCachedDocument(file);
            Entry old = before.get(file);
            boolean edited = live && document != null && documents.isFileModified(file) && !Long.valueOf(document.getModificationStamp()).equals(stamps.get(file));
            if (old != null && old.document() == document && (edited || samePlaces(old, e.getValue()))) {
                entries.put(file, before.remove(file));
                continue;
            }
            entries.put(file, place(e.getValue(), document));
            changed |= document != null;
        }
        for (Entry gone : before.values()) {
            changed |= gone.document() != null;
            forget(gone);
        }
        return changed;
    }

    /** Whether these are the findings an entry has, and its markers are where they belong. */
    private static boolean samePlaces(Entry old, List<Finding> findings) {
        if (!old.findings().equals(findings)) return false;
        for (Placed p : old.placed()) {
            RangeMarker m = p.marker();
            if (!m.isValid() || !new Placement.Span(m.getStartOffset(), m.getEndOffset()).equals(Placement.of(old.document().getImmutableCharSequence(), p.finding()))) return false;
        }
        return true;
    }

    private static Entry place(List<Finding> findings, Document document) {
        List<Placed> placed = new ArrayList<>();
        if (document != null) {
            for (Finding f : findings) {
                Placement.Span span = Placement.of(document.getImmutableCharSequence(), f);
                placed.add(new Placed(f, document.createRangeMarker(span.start(), span.end())));
            }
        }
        return new Entry(findings, document, placed);
    }

    private static void forget(Entry e) {
        for (Placed p : e.placed()) p.marker().dispose();
    }

    /** The findings of a file where they are in the document now, without those whose code is gone. */
    synchronized List<Placed> placed(VirtualFile file, Document document) {
        Entry e = entries.get(file);
        if (e == null) return List.of();
        if (e.document() != document) {
            // Opened since the check.
            forget(e);
            e = place(e.findings(), document);
            entries.put(file, e);
        }
        List<Placed> out = new ArrayList<>();
        for (Placed p : e.placed()) {
            RangeMarker m = p.marker();
            if (m.isValid()) out.add(p);
        }
        return out;
    }

    synchronized void clear() {
        entries.values().forEach(FindingStore::forget);
        entries.clear();
    }
}
