package tech.clientra.voxium.engine;

/** The engine could not be started or did not answer as it should. The message is meant for the user. */
public class EngineException extends Exception {
    public EngineException(String message) {
        super(message);
    }
}
