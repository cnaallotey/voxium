package tech.clientra.voxium;

import com.intellij.icons.AllIcons;
import com.intellij.openapi.actionSystem.ActionManager;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.fileEditor.OpenFileDescriptor;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowFactory;
import com.intellij.ui.ColoredListCellRenderer;
import com.intellij.ui.DoubleClickListener;
import com.intellij.ui.ScrollPaneFactory;
import com.intellij.ui.SimpleTextAttributes;
import com.intellij.ui.components.JBList;
import com.intellij.ui.content.Content;
import com.intellij.ui.content.ContentFactory;
import java.awt.event.KeyEvent;
import java.awt.event.MouseEvent;
import java.util.ArrayList;
import java.util.List;
import javax.swing.DefaultListModel;
import javax.swing.Icon;
import javax.swing.JComponent;
import javax.swing.JList;
import javax.swing.KeyStroke;
import org.jetbrains.annotations.NotNull;
import tech.clientra.voxium.engine.Finding;
import tech.clientra.voxium.engine.Level;
import tech.clientra.voxium.engine.Report;

/** The Voxium tool window: every violation of the project, also in files that are not open. */
public final class VoxiumToolWindow implements ToolWindowFactory, DumbAware {

    /** A finding and the folder its path is in. */
    record Row(String root, Finding finding) {}

    @Override
    public void createToolWindowContent(@NotNull Project project, @NotNull ToolWindow window) {
        DefaultListModel<Row> rows = new DefaultListModel<>();
        JBList<Row> list = new JBList<>(rows);
        list.setCellRenderer(new Renderer());
        list.registerKeyboardAction(e -> open(project, list.getSelectedValue()), KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), JComponent.WHEN_FOCUSED);
        new DoubleClickListener() {
            @Override
            protected boolean onDoubleClick(@NotNull MouseEvent event) {
                return open(project, list.getSelectedValue());
            }
        }.installOn(list);
        Runnable fill = () -> {
            VoxiumService.Status status = VoxiumService.get(project).status();
            list.getEmptyText().setText(emptyText(status));
            Row selected = list.getSelectedValue();
            rows.clear();
            rows.addAll(rowsOf(status.report()));
            if (selected != null) list.setSelectedValue(selected, false);
        };
        fill.run();
        Content content = ContentFactory.getInstance().createContent(ScrollPaneFactory.createScrollPane(list, true), "", false);
        project.getMessageBus().connect(content).subscribe(VoxiumListener.TOPIC, fill::run);
        window.getContentManager().addContent(content);
        AnAction check = ActionManager.getInstance().getAction("Voxium.CheckProject");
        if (check != null) window.setTitleActions(List.of(check));
    }

    static List<Row> rowsOf(Report report) {
        List<Row> out = new ArrayList<>();
        if (report != null) for (Report.Root r : report.roots()) for (Finding f : r.findings()) out.add(new Row(r.root(), f));
        return out;
    }

    static String emptyText(VoxiumService.Status status) {
        if (status.problem() != null) return status.problem();
        if (!status.hasRules()) return "No " + Voxium.RULES_FILE + " in this project";
        return status.report() == null ? "Checking…" : status.report().summary();
    }

    private static boolean open(Project project, Row row) {
        if (row == null) return false;
        VirtualFile file = LocalFileSystem.getInstance().findFileByPath(row.root() + "/" + row.finding().file());
        if (file == null) return false;
        new OpenFileDescriptor(project, file, row.finding().line(), row.finding().start()).navigate(true);
        return true;
    }

    private static final class Renderer extends ColoredListCellRenderer<Row> {
        @Override
        protected void customizeCellRenderer(@NotNull JList<? extends Row> list, Row row, int index, boolean selected, boolean focus) {
            Finding f = row.finding();
            setIcon(icon(f.level()));
            append(f.title());
            append("  " + f.file() + ":" + (f.line() + 1), SimpleTextAttributes.GRAYED_ATTRIBUTES);
        }

        private static Icon icon(Level level) {
            return switch (level) {
                case ERROR -> AllIcons.General.Error;
                case WARNING -> AllIcons.General.Warning;
                case INFORMATION -> AllIcons.General.Information;
            };
        }
    }
}
