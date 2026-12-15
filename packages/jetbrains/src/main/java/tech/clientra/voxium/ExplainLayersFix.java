package tech.clientra.voxium;

import com.intellij.codeInsight.intention.IntentionAction;
import com.intellij.codeInsight.intention.LowPriorityAction;
import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.ui.Messages;
import com.intellij.psi.PsiFile;
import org.jetbrains.annotations.NotNull;

/** Shows the layer order in a dialog. */
final class ExplainLayersFix implements IntentionAction, LowPriorityAction {
    private final String order;

    ExplainLayersFix(String order) {
        this.order = order;
    }

    static void show(Project project, String order) {
        Messages.showInfoMessage(project, order, "Voxium Layer Order");
    }

    @Override
    public @NotNull String getText() {
        return "Voxium: Explain the layer order";
    }

    @Override
    public @NotNull String getFamilyName() {
        return getText();
    }

    @Override
    public boolean isAvailable(@NotNull Project project, Editor editor, PsiFile file) {
        return true;
    }

    @Override
    public void invoke(@NotNull Project project, Editor editor, PsiFile file) {
        ApplicationManager.getApplication().invokeLater(() -> show(project, order), project.getDisposed());
    }

    @Override
    public @NotNull IntentionPreviewInfo generatePreview(@NotNull Project project, @NotNull Editor editor, @NotNull PsiFile file) {
        return IntentionPreviewInfo.EMPTY;
    }

    @Override
    public boolean startInWriteAction() {
        return false;
    }
}
