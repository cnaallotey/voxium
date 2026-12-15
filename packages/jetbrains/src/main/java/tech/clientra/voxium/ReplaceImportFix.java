package tech.clientra.voxium;

import com.intellij.codeInsight.intention.HighPriorityAction;
import com.intellij.codeInsight.intention.IntentionAction;
import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.editor.RangeMarker;
import com.intellij.openapi.project.Project;
import com.intellij.psi.PsiFile;
import org.jetbrains.annotations.NotNull;

/** Imports a module's entry file in place of one of its insides. */
final class ReplaceImportFix implements IntentionAction, HighPriorityAction {
    private final RangeMarker place;
    private final String now;
    private final String name;

    ReplaceImportFix(RangeMarker place, String name) {
        this.place = place;
        this.name = name;
        now = textAt(place);
    }

    private static String textAt(RangeMarker m) {
        return m.getDocument().getImmutableCharSequence().subSequence(m.getStartOffset(), m.getEndOffset()).toString();
    }

    @Override
    public @NotNull String getText() {
        return "Import from " + name + " instead";
    }

    @Override
    public @NotNull String getFamilyName() {
        return "Voxium: Import the entry file of the module instead";
    }

    /** Only while the import it was offered for is still written there. */
    @Override
    public boolean isAvailable(@NotNull Project project, Editor editor, PsiFile file) {
        return place.isValid() && textAt(place).equals(now);
    }

    @Override
    public void invoke(@NotNull Project project, Editor editor, PsiFile file) {
        if (!isAvailable(project, editor, file)) return;
        Document document = place.getDocument();
        document.replaceString(place.getStartOffset(), place.getEndOffset(), name);
    }

    @Override
    public @NotNull IntentionPreviewInfo generatePreview(@NotNull Project project, @NotNull Editor editor, @NotNull PsiFile file) {
        return new IntentionPreviewInfo.CustomDiff(file.getFileType(), now, name);
    }

    @Override
    public boolean startInWriteAction() {
        return true;
    }
}
