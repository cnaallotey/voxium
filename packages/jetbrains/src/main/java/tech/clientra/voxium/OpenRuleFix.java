package tech.clientra.voxium;

import com.intellij.codeInsight.intention.IntentionAction;
import com.intellij.codeInsight.intention.LowPriorityAction;
import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.OpenFileDescriptor;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.psi.PsiFile;
import org.jetbrains.annotations.NotNull;
import tech.clientra.voxium.engine.Placement;

/** Opens the rule in voxium/architecture.json. */
final class OpenRuleFix implements IntentionAction, LowPriorityAction {
    private final String rule;

    OpenRuleFix(String rule) {
        this.rule = rule;
    }

    @Override
    public @NotNull String getText() {
        return "Voxium: Open " + rule + " in " + Voxium.RULES_FILE;
    }

    @Override
    public @NotNull String getFamilyName() {
        return "Voxium: Open the rule in " + Voxium.RULES_FILE;
    }

    @Override
    public boolean isAvailable(@NotNull Project project, Editor editor, PsiFile file) {
        return true;
    }

    @Override
    public void invoke(@NotNull Project project, Editor editor, PsiFile file) {
        VirtualFile virtual = file.getVirtualFile();
        VirtualFile root = virtual == null ? null : Roots.of(virtual, VoxiumService.get(project).roots());
        VirtualFile rules = root == null ? null : root.findFileByRelativePath(Voxium.RULES_FILE);
        Document document = rules == null ? null : FileDocumentManager.getInstance().getDocument(rules);
        if (document == null) return;
        new OpenFileDescriptor(project, rules, Placement.ofRule(document.getImmutableCharSequence(), rule)).navigate(true);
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
