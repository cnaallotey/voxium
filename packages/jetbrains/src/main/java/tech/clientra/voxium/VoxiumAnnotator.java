package tech.clientra.voxium;

import com.intellij.lang.annotation.AnnotationBuilder;
import com.intellij.lang.annotation.AnnotationHolder;
import com.intellij.lang.annotation.ExternalAnnotator;
import com.intellij.lang.annotation.HighlightSeverity;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.util.TextRange;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.psi.FileViewProvider;
import com.intellij.psi.PsiFile;
import java.util.List;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;
import tech.clientra.voxium.engine.Finding;
import tech.clientra.voxium.engine.Level;

/**
 * Draws what the service found, in files of every language. It never checks by itself: the service asks for a new pass
 * when a check is done.
 */
public final class VoxiumAnnotator extends ExternalAnnotator<VoxiumAnnotator.Open, VoxiumAnnotator.Open> {

    /** A document whose findings to draw. */
    public record Open(VirtualFile file, Document document) {}

    /** Also in a file with syntax errors, which is when the engine may not be able to read it. */
    @Override
    public @Nullable Open collectInformation(@NotNull PsiFile file, @NotNull Editor editor, boolean hasErrors) {
        return collectInformation(file);
    }

    @Override
    public @Nullable Open collectInformation(@NotNull PsiFile file) {
        FileViewProvider view = file.getViewProvider();
        // A file of several languages, such as a Vue component, is asked about once for each.
        if (view.getPsi(view.getBaseLanguage()) != file) return null;
        VirtualFile virtual = file.getVirtualFile();
        Document document = view.getDocument();
        return virtual == null || document == null ? null : new Open(virtual, document);
    }

    @Override
    public @Nullable Open doAnnotate(Open open) {
        return open;
    }

    @Override
    public void apply(@NotNull PsiFile file, Open open, @NotNull AnnotationHolder holder) {
        if (open == null) return;
        List<Placed> all = VoxiumService.get(file.getProject()).placed(open.file(), open.document());
        for (Placed p : all) {
            Finding f = p.finding();
            AnnotationBuilder a = holder.newAnnotation(severity(f.level()), f.title())
                .range(new TextRange(p.marker().getStartOffset(), p.marker().getEndOffset()))
                .tooltip(Tooltip.html(f));
            for (String name : f.replace()) a = a.withFix(new ReplaceImportFix(p.marker(), name));
            if (f.layers() != null) a = a.withFix(new ExplainLayersFix(f.layers()));
            if (f.inRules()) a = a.withFix(new OpenRuleFix(f.rule()));
            a.create();
        }
    }

    static HighlightSeverity severity(Level level) {
        return switch (level) {
            case ERROR -> HighlightSeverity.ERROR;
            case WARNING -> HighlightSeverity.WARNING;
            case INFORMATION -> HighlightSeverity.WEAK_WARNING;
        };
    }
}
