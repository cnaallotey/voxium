package tech.clientra.voxium;

import com.intellij.ide.trustedProjects.TrustedProjectsListener;
import com.intellij.openapi.project.Project;
import org.jetbrains.annotations.NotNull;

/** Starts Voxium when the user trusts a project that is already open. */
public final class VoxiumTrustListener implements TrustedProjectsListener {
    @Override
    public void onProjectTrusted(@NotNull Project project) {
        VoxiumService.get(project).start();
    }
}
