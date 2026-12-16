package tech.clientra.voxium;

import com.intellij.openapi.project.Project;
import com.intellij.openapi.wm.StatusBar;
import com.intellij.openapi.wm.StatusBarWidget;
import com.intellij.openapi.wm.StatusBarWidgetFactory;
import com.intellij.util.Consumer;
import java.awt.Component;
import java.awt.event.MouseEvent;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/** The Voxium item in the status bar: how many rules are broken. A click checks the project again. */
public final class VoxiumWidgetFactory implements StatusBarWidgetFactory {
    static final String ID = "tech.clientra.voxium.status";

    @Override
    public @NotNull String getId() {
        return ID;
    }

    @Override
    public @NotNull String getDisplayName() {
        return Voxium.NAME;
    }

    @Override
    public @NotNull StatusBarWidget createWidget(@NotNull Project project) {
        return new Widget(project);
    }

    static String text(VoxiumService.Status s) {
        if (!s.hasRules()) return "";
        if (s.problem() != null || s.report() != null && s.report().error() != null) return "Voxium: cannot check";
        if (s.report() == null || s.report().errors() + s.report().warnings() == 0) return Voxium.NAME;
        return "Voxium: " + s.report().errors() + " blocking, " + s.report().warnings() + (s.report().warnings() == 1 ? " warning" : " warnings");
    }

    static String tooltip(VoxiumService.Status s) {
        if (s.problem() != null) return s.problem();
        if (s.report() == null) return Voxium.NAME;
        if (s.report().error() != null) return "Voxium cannot read the rules of a folder. Click to check again.";
        return "Voxium: " + s.report().summary() + " Click to check the project.";
    }

    private static final class Widget implements StatusBarWidget, StatusBarWidget.TextPresentation {
        private final Project project;

        Widget(Project project) {
            this.project = project;
        }

        @Override
        public @NotNull String ID() {
            return ID;
        }

        @Override
        public void install(@NotNull StatusBar bar) {
            project.getMessageBus().connect(this).subscribe(VoxiumListener.TOPIC, () -> bar.updateWidget(ID));
        }

        @Override
        public WidgetPresentation getPresentation() {
            return this;
        }

        @Override
        public @NotNull String getText() {
            return text(VoxiumService.get(project).status());
        }

        @Override
        public float getAlignment() {
            return Component.CENTER_ALIGNMENT;
        }

        @Override
        public @Nullable String getTooltipText() {
            return tooltip(VoxiumService.get(project).status());
        }

        @Override
        public @Nullable Consumer<MouseEvent> getClickConsumer() {
            return e -> VoxiumService.get(project).checkProject();
        }

        @Override
        public void dispose() {}
    }
}
