package tech.clientra.voxium;

import com.intellij.openapi.project.Project;
import com.intellij.openapi.project.ProjectUtil;
import com.intellij.openapi.roots.ProjectRootManager;
import com.intellij.openapi.vfs.VfsUtilCore;
import com.intellij.openapi.vfs.VirtualFile;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** The folders of a project that Voxium checks: the project's own folder and its content roots, where they have rules. */
final class Roots {
    private Roots() {}

    /** Needs a read action. */
    static List<VirtualFile> folders(Project project) {
        Set<VirtualFile> all = new LinkedHashSet<>();
        VirtualFile base = ProjectUtil.guessProjectDir(project);
        if (base != null) all.add(base);
        all.addAll(List.of(ProjectRootManager.getInstance(project).getContentRoots()));
        List<VirtualFile> out = new ArrayList<>();
        for (VirtualFile f : all) if (f.isValid() && f.isInLocalFileSystem() && f.isDirectory()) out.add(f);
        return out;
    }

    /** Needs a read action. */
    static List<VirtualFile> withRules(Project project) {
        List<VirtualFile> out = new ArrayList<>();
        for (VirtualFile f : folders(project)) {
            VirtualFile rules = f.findFileByRelativePath(Voxium.RULES_FILE);
            if (rules != null && !rules.isDirectory()) out.add(f);
        }
        return out;
    }

    /** The innermost of the folders a file is in, or null. */
    static VirtualFile of(VirtualFile file, List<VirtualFile> roots) {
        VirtualFile best = null;
        for (VirtualFile root : roots) {
            if (VfsUtilCore.isAncestor(root, file, true) && (best == null || VfsUtilCore.isAncestor(best, root, true))) best = root;
        }
        return best;
    }

    /** The path of a file within a folder, with forward slashes. */
    static String relative(VirtualFile file, VirtualFile root) {
        return VfsUtilCore.getRelativePath(file, root, '/');
    }
}
