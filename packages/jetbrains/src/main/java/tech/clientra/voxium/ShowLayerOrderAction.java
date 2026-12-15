package tech.clientra.voxium;

import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.project.DumbAwareAction;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.ui.Messages;
import org.jetbrains.annotations.NotNull;

/** Shows the layers top to bottom and, for the file in the editor, what it may import. */
public final class ShowLayerOrderAction extends DumbAwareAction {
    @Override
    public void actionPerformed(@NotNull AnActionEvent e) {
        Project project = e.getProject();
        if (project == null) return;
        VoxiumService.get(project).layers(e.getData(CommonDataKeys.VIRTUAL_FILE)).whenComplete((order, error) ->
            ApplicationManager.getApplication().invokeLater(() -> {
                if (error == null) ExplainLayersFix.show(project, order);
                else Messages.showWarningDialog(project, error.getMessage(), Voxium.NAME);
            }, project.getDisposed()));
    }

    @Override
    public void update(@NotNull AnActionEvent e) {
        Project project = e.getProject();
        e.getPresentation().setEnabled(project != null && VoxiumService.get(project).status().report() != null);
    }

    @Override
    public @NotNull ActionUpdateThread getActionUpdateThread() {
        return ActionUpdateThread.BGT;
    }
}
