package tech.clientra.voxium;

import com.intellij.notification.Notification;
import com.intellij.notification.NotificationAction;
import com.intellij.notification.NotificationGroupManager;
import com.intellij.notification.NotificationType;
import com.intellij.openapi.options.ShowSettingsUtil;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.util.text.StringUtil;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowManager;
import tech.clientra.voxium.engine.Report;

/** The balloons of a project: one for a problem, until it is solved or asked about again, and the sum of a check. */
final class VoxiumNotifier {
    private final Project project;
    private String told;

    VoxiumNotifier(Project project) {
        this.project = project;
    }

    /** @param asked whether the user just asked for a check, and so wants an answer */
    synchronized void problem(String message, boolean asked) {
        if (!asked && message.equals(told)) return;
        told = message;
        balloon(message, NotificationType.ERROR)
            .addAction(NotificationAction.createSimpleExpiring("Check again", () -> VoxiumService.get(project).checkProject()))
            .addAction(NotificationAction.createSimple("Open settings", () -> ShowSettingsUtil.getInstance().showSettingsDialog(project, VoxiumConfigurable.class)))
            .notify(project);
    }

    synchronized void solved() {
        told = null;
    }

    void warn(String message) {
        balloon(message, NotificationType.WARNING).notify(project);
    }

    void summary(Report report) {
        String error = report.error();
        Notification n = error == null ? balloon(report.summary(), NotificationType.INFORMATION) : balloon("Voxium cannot check this project. " + error, NotificationType.ERROR);
        n.addAction(NotificationAction.createSimpleExpiring("Show problems", () -> showProblems(project))).notify(project);
    }

    static void showProblems(Project project) {
        ToolWindow window = ToolWindowManager.getInstance(project).getToolWindow(Voxium.TOOL_WINDOW);
        if (window != null) window.activate(null);
    }

    private static Notification balloon(String text, NotificationType type) {
        // The text can name files and rules of the project, so it is no HTML.
        return NotificationGroupManager.getInstance().getNotificationGroup(Voxium.NOTIFICATIONS).createNotification(Voxium.NAME, StringUtil.escapeXmlEntities(text), type);
    }
}
