package tech.clientra.voxium.engine;

import java.util.List;
import java.util.Map;

/**
 * A folder to check.
 *
 * @param root    absolute path of a folder with a voxium/architecture.json
 * @param open    the text of files with unsaved changes, by path within the folder
 * @param changed paths within the folder that changed, appeared or went away on disk since the last request
 */
public record RootRequest(String root, Map<String, String> open, List<String> changed) {}
