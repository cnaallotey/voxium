package tech.clientra.voxium;

import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory;
import com.intellij.openapi.options.Configurable;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.ui.TextFieldWithBrowseButton;
import com.intellij.ui.components.JBCheckBox;
import com.intellij.util.ui.FormBuilder;
import javax.swing.JComponent;
import javax.swing.JPanel;
import javax.swing.JSpinner;
import javax.swing.SpinnerNumberModel;
import org.jetbrains.annotations.Nls;

/** Settings | Tools | Voxium. */
public final class VoxiumConfigurable implements Configurable {
    private JBCheckBox checkOnType;
    private JSpinner typingDelay;
    private JBCheckBox showAcceptedDebt;
    private TextFieldWithBrowseButton nodePath;

    @Override
    public @Nls String getDisplayName() {
        return Voxium.NAME;
    }

    @Override
    public JComponent createComponent() {
        checkOnType = new JBCheckBox("Check unsaved changes as you type");
        typingDelay = new JSpinner(new SpinnerNumberModel(400, VoxiumSettings.SHORTEST_DELAY, 60_000, 50));
        showAcceptedDebt = new JBCheckBox("Also show violations accepted in voxium/baseline.json");
        nodePath = new TextFieldWithBrowseButton();
        nodePath.addBrowseFolderListener(null, FileChooserDescriptorFactory.createSingleFileNoJarsDescriptor().withTitle("Choose the Node.js Program"));
        return FormBuilder.createFormBuilder()
            .addComponent(checkOnType)
            .addTooltip("When off, files are checked when they are saved.")
            .addLabeledComponent("Milliseconds to wait after the last keystroke:", typingDelay)
            .addComponent(showAcceptedDebt)
            .addSeparator()
            .addLabeledComponent("Node.js program:", nodePath)
            .addTooltip("Leave empty to use the one on your PATH. Voxium needs Node.js 20 or newer.")
            .addComponentFillVertically(new JPanel(), 0)
            .getPanel();
    }

    @Override
    public boolean isModified() {
        VoxiumSettings.Values now = VoxiumSettings.get().getState();
        return now.checkOnType != checkOnType.isSelected()
            || now.typingDelay != (Integer) typingDelay.getValue()
            || now.showAcceptedDebt != showAcceptedDebt.isSelected()
            || !now.nodePath.equals(nodePath.getText().strip());
    }

    @Override
    public void apply() {
        VoxiumSettings.Values values = new VoxiumSettings.Values();
        values.checkOnType = checkOnType.isSelected();
        values.typingDelay = (Integer) typingDelay.getValue();
        values.showAcceptedDebt = showAcceptedDebt.isSelected();
        values.nodePath = nodePath.getText().strip();
        VoxiumSettings.get().loadState(values);
        for (Project project : ProjectManager.getInstance().getOpenProjects()) VoxiumService.get(project).settingsChanged();
    }

    @Override
    public void reset() {
        VoxiumSettings.Values now = VoxiumSettings.get().getState();
        checkOnType.setSelected(now.checkOnType);
        typingDelay.setValue(Math.max(VoxiumSettings.SHORTEST_DELAY, now.typingDelay));
        showAcceptedDebt.setSelected(now.showAcceptedDebt);
        nodePath.setText(now.nodePath);
    }

    @Override
    public void disposeUIResources() {
        checkOnType = null;
        typingDelay = null;
        showAcceptedDebt = null;
        nodePath = null;
    }
}
