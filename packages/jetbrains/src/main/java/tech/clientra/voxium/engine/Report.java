package tech.clientra.voxium.engine;

import java.util.List;

/** The answer to one check, for every folder with rules it asked about. */
public record Report(List<Root> roots, int errors, int warnings, String summary) {

    /**
     * @param root  the folder, as it was asked about
     * @param error why its rules could not be read or the check failed, else null
     */
    public record Root(String root, String error, List<Finding> findings) {}

    /** Why a folder could not be checked, or null when all were. */
    public String error() {
        return roots.stream().map(Root::error).filter(e -> e != null).findFirst().orElse(null);
    }
}
