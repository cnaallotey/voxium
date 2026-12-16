package tech.clientra.voxium;

import com.intellij.openapi.project.Project;
import com.intellij.openapi.startup.ProjectActivity;
import kotlin.Unit;
import kotlin.coroutines.Continuation;
import org.jetbrains.annotations.NotNull;

/** Starts Voxium in the background once a project is open. */
public final class VoxiumStartup implements ProjectActivity {
    @Override
    public Object execute(@NotNull Project project, @NotNull Continuation<? super Unit> continuation) {
        VoxiumService.get(project).start();
        return Unit.INSTANCE;
    }
}
